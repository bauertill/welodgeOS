import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { parseDay } from "~/lib/dates";
import { formatRange } from "~/lib/format";
import { guestName, isNamed } from "~/lib/rooming";
import { opsStatusLabels, type OpsCaseKind } from "~/lib/ops-cases";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { logAudit } from "~/server/audit";
import { deliverImmediate, notify } from "~/server/notify";
import { guestsOf } from "~/server/rooming";

/**
 * The call log and additional requests on Operations (doc §6.14, Ami 2026-12-11: "we should also
 * have call log (issue report list / history) and additional request tab"). An issue is a call or
 * message about something wrong, followed until it is solved; a request is something a guest asks
 * for on top — an extra bed, a late check-out — with what the hotel charges and what we charge.
 * Each keeps its history: every note, status change and hand-over, by whom and when.
 */

const kind = z.enum(["ISSUE", "REQUEST"]);
const status = z.enum(["OPEN", "IN_PROGRESS", "DONE", "DECLINED"]);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullish();
const money = z.number().int().min(0).max(1_000_000_000).nullish();

const caseInput = z.object({
  id: z.string().optional(),
  eventId: z.string(),
  kind,
  propertyId: z.string().nullish(),
  slotId: z.string().nullish(),
  stayId: z.string().nullish(),
  reportedBy: z.string().trim().max(200).nullish(),
  channel: z.enum(["CALL", "WHATSAPP", "EMAIL", "IN_PERSON", "GUEST_PAGE", "OTHER"]).nullish(),
  title: z.string().trim().min(1, "Say what it is about.").max(300),
  details: z.string().trim().max(5000).nullish(),
  urgency: z.enum(["URGENT", "NORMAL", "LOW"]).default("NORMAL"),
  requestType: z.string().trim().max(100).nullish(),
  fromDate: day,
  toDate: day,
  costCents: money,
  priceCents: money,
  currency: z.string().length(3).nullish(),
  assigneeId: z.string().nullish(),
  /** When the call or message came — now when not given (Claude logs a chat from earlier). */
  reportedAt: z.coerce.date().nullish(),
});

const where = (kind: OpsCaseKind) => (kind === "ISSUE" ? "Call log" : "Additional request");
const linkOf = (eventId: string, kind: OpsCaseKind, id: string) => `/events/${eventId}/operations/${kind === "ISSUE" ? "issues" : "requests"}?case=${id}`;

export const opsCaseRouter = createTRPCRouter({
  /** The entries of one kind at the event, newest first, each with its history. */
  list: protectedProcedure.input(z.object({ eventId: z.string(), kind })).query(async ({ ctx, input }) => {
    const [cases, event] = await Promise.all([
      ctx.db.opsCase.findMany({
        where: { eventId: input.eventId, kind: input.kind },
        orderBy: { reportedAt: "desc" },
        include: {
          property: { select: { id: true, name: true } },
          slot: { select: { slotNumber: true, unitNumber: true, category: { select: { name: true } } } },
          stay: { select: { checkIn: true, checkOut: true, guests: true } },
          client: { select: { name: true, shortName: true } },
          assignee: { select: { id: true, name: true, email: true } },
          createdBy: { select: { name: true, email: true } },
          defect: { select: { id: true, status: true } },
          notes: { orderBy: { at: "asc" }, include: { by: { select: { name: true, email: true } } } },
        },
      }),
      ctx.db.event.findUniqueOrThrow({ where: { id: input.eventId }, select: { currency: true } }),
    ]);
    return {
      currency: event.currency,
      cases: cases.map((one) => ({
        ...one,
        fromDate: one.fromDate ? one.fromDate.toISOString().slice(0, 10) : null,
        toDate: one.toDate ? one.toDate.toISOString().slice(0, 10) : null,
        room: one.slot ? `${one.slot.category.name} ${one.slot.unitNumber ? `No. ${one.slot.unitNumber}` : `#${one.slot.slotNumber}`}` : null,
        guests: one.stay ? guestsOf(one.stay.guests).filter(isNamed).map(guestName) : [],
        client: one.client ? (one.client.shortName ?? one.client.name) : null,
        assignee: one.assignee ? { id: one.assignee.id, name: one.assignee.name ?? one.assignee.email } : null,
        createdBy: one.createdBy ? (one.createdBy.name ?? one.createdBy.email) : null,
        notes: one.notes.map((note) => ({ id: note.id, text: note.text, status: note.status, at: note.at, by: note.by ? (note.by.name ?? note.by.email) : null })),
      })),
    };
  }),

  /** For the tabs: open issues (and how many urgent) and open requests. */
  counts: protectedProcedure.input(z.object({ eventId: z.string() })).query(async ({ ctx, input }) => {
    const open = await ctx.db.opsCase.groupBy({ by: ["kind", "urgency"], where: { eventId: input.eventId, status: { in: ["OPEN", "IN_PROGRESS"] } }, _count: true });
    const sum = (test: (row: (typeof open)[number]) => boolean) => open.filter(test).reduce((total, row) => total + row._count, 0);
    return { issues: sum((row) => row.kind === "ISSUE"), urgent: sum((row) => row.kind === "ISSUE" && row.urgency === "URGENT"), requests: sum((row) => row.kind === "REQUEST") };
  }),

  /** What an entry can be about: the event's properties with rooms sold, their rooms and the stays in them. */
  context: protectedProcedure.input(z.object({ eventId: z.string() })).query(async ({ ctx, input }) => {
    const [nights, stays, team] = await Promise.all([
      ctx.db.roomNight.findMany({
        where: { eventId: input.eventId, salesState: "SOLD", slot: { category: { kind: "ROOM" } } },
        distinct: ["slotId"],
        select: { slotId: true, client: { select: { name: true, shortName: true } }, slot: { select: { slotNumber: true, unitNumber: true, category: { select: { name: true, sortOrder: true, property: { select: { id: true, name: true } } } } } } },
      }),
      ctx.db.roomingStay.findMany({
        where: { removedAt: null, salesRequest: { eventId: input.eventId } },
        orderBy: { checkIn: "asc" },
        select: { id: true, slotId: true, checkIn: true, checkOut: true, guests: true },
      }),
      ctx.db.user.findMany({ where: { removedAt: null }, orderBy: [{ name: "asc" }, { email: "asc" }], select: { id: true, name: true, email: true } }),
    ]);
    const properties = new Map<string, { id: string; name: string; rooms: { slotId: string; label: string; client: string | null; sort: [number, string, number]; stays: { id: string; label: string }[] }[] }>();
    for (const night of nights) {
      const property = night.slot.category.property;
      const entry = properties.get(property.id) ?? { id: property.id, name: property.name, rooms: [] };
      entry.rooms.push({
        slotId: night.slotId,
        label: `${night.slot.category.name} ${night.slot.unitNumber ? `No. ${night.slot.unitNumber}` : `#${night.slot.slotNumber}`}`,
        client: night.client ? (night.client.shortName ?? night.client.name) : null,
        sort: [night.slot.category.sortOrder, night.slot.category.name, night.slot.slotNumber],
        stays: stays
          .filter((stay) => stay.slotId === night.slotId)
          .map((stay) => ({ id: stay.id, label: `${guestsOf(stay.guests).filter(isNamed).map(guestName).join(", ") || "No names"} · ${formatRange(stay.checkIn, stay.checkOut)}` })),
      });
      properties.set(property.id, entry);
    }
    const list = [...properties.values()].sort((a, b) => a.name.localeCompare(b.name));
    for (const property of list) property.rooms.sort((a, b) => a.sort[0] - b.sort[0] || a.sort[1].localeCompare(b.sort[1]) || a.sort[2] - b.sort[2]);
    return { properties: list.map((property) => ({ ...property, rooms: property.rooms.map(({ sort: _sort, ...room }) => room) })), team: team.map((one) => ({ id: one.id, name: one.name ?? one.email })) };
  }),

  /** Log a new entry, or change one. The client follows from the stay, else from the room's sale. */
  save: protectedProcedure.input(caseInput).mutation(async ({ ctx, input }) => {
    const actorId = ctx.session.user.id;
    let clientId: string | null = null;
    if (input.stayId) {
      const stay = await ctx.db.roomingStay.findUniqueOrThrow({ where: { id: input.stayId }, select: { slotId: true, salesRequest: { select: { clientId: true } } } });
      clientId = stay.salesRequest.clientId;
      input.slotId ??= stay.slotId;
    } else if (input.slotId) {
      const night = await ctx.db.roomNight.findFirst({ where: { eventId: input.eventId, slotId: input.slotId, salesState: "SOLD" }, select: { clientId: true } });
      clientId = night?.clientId ?? null;
    }
    if (input.slotId && !input.propertyId) {
      const slot = await ctx.db.roomSlot.findUniqueOrThrow({ where: { id: input.slotId }, select: { category: { select: { propertyId: true } } } });
      input.propertyId = slot.category.propertyId;
    }
    if (input.fromDate && input.toDate && input.toDate < input.fromDate) throw new TRPCError({ code: "BAD_REQUEST", message: "The end date is before the start." });
    const data = {
      propertyId: input.propertyId ?? null,
      slotId: input.slotId ?? null,
      stayId: input.stayId ?? null,
      clientId,
      reportedBy: input.reportedBy || null,
      channel: input.channel ?? null,
      title: input.title,
      details: input.details || null,
      urgency: input.urgency,
      requestType: input.kind === "REQUEST" ? input.requestType || null : null,
      fromDate: input.fromDate ? parseDay(input.fromDate) : null,
      toDate: input.toDate ? parseDay(input.toDate) : null,
      costCents: input.kind === "REQUEST" ? (input.costCents ?? null) : null,
      priceCents: input.kind === "REQUEST" ? (input.priceCents ?? null) : null,
      currency: input.kind === "REQUEST" ? (input.currency ?? null) : null,
      assigneeId: input.assigneeId ?? null,
      ...(input.reportedAt && { reportedAt: input.reportedAt }),
    };
    const before = input.id ? await ctx.db.opsCase.findUniqueOrThrow({ where: { id: input.id }, select: { assigneeId: true, title: true } }) : null;
    const saved = await ctx.db.$transaction(async (tx) => {
      const one = input.id
        ? await tx.opsCase.update({ where: { id: input.id }, data })
        : await tx.opsCase.create({ data: { ...data, kind: input.kind, eventId: input.eventId, createdById: actorId } });
      await logAudit(tx, { actorId, entity: "Event", entityId: input.eventId, summary: `${where(input.kind)} ${before ? "changed" : "logged"}: ${input.title}` });
      if (data.assigneeId && data.assigneeId !== before?.assigneeId)
        await notify(tx, { to: [data.assigneeId], actorId, kind: "OPS_CASE", title: `${where(input.kind)} for you: ${input.title}`, body: input.details ?? null, link: linkOf(input.eventId, input.kind, one.id) });
      return one;
    });
    await deliverImmediate(ctx.db);
    return { id: saved.id };
  }),

  /** A note in its history — what was done or said — and, with it, a new status if it moved. */
  addNote: protectedProcedure.input(z.object({ id: z.string(), text: z.string().trim().max(5000), status: status.nullish() })).mutation(async ({ ctx, input }) => {
    const one = await ctx.db.opsCase.findUniqueOrThrow({ where: { id: input.id }, select: { kind: true, eventId: true, title: true, status: true, assigneeId: true, createdById: true } });
    const moved = input.status && input.status !== one.status ? input.status : null;
    if (!input.text && !moved) throw new TRPCError({ code: "BAD_REQUEST", message: "Write a note or change the status." });
    const label = moved ? opsStatusLabels[one.kind][moved] : null;
    await ctx.db.$transaction(async (tx) => {
      await tx.opsCaseNote.create({ data: { caseId: input.id, text: input.text, status: moved, byId: ctx.session.user.id } });
      if (moved) await tx.opsCase.update({ where: { id: input.id }, data: { status: moved, closedAt: moved === "DONE" || moved === "DECLINED" ? new Date() : null } });
      await logAudit(tx, { actorId: ctx.session.user.id, entity: "Event", entityId: one.eventId, summary: `${where(one.kind)} — ${one.title}: ${label ? `now ${label}` : "note added"}`, changes: input.text || null });
      await notify(tx, {
        to: [one.assigneeId, one.createdById],
        actorId: ctx.session.user.id,
        kind: "OPS_CASE",
        title: `${one.title}: ${label ? `now ${label}` : "a new note"}`,
        body: input.text || null,
        link: linkOf(one.eventId, one.kind, input.id),
      });
    });
    await deliverImmediate(ctx.db);
    return { ok: true };
  }),

  /** An issue with the room itself becomes a defect on the Defects view (doc §6.10), to judge and fix. */
  makeDefect: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const one = await ctx.db.opsCase.findUniqueOrThrow({ where: { id: input.id }, select: { eventId: true, slotId: true, stayId: true, title: true, details: true, reportedBy: true, defectId: true, status: true } });
    if (one.defectId) throw new TRPCError({ code: "BAD_REQUEST", message: "It is a defect already." });
    if (!one.slotId) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose the room first — a defect is in a room." });
    await ctx.db.$transaction(async (tx) => {
      const defect = await tx.defect.create({
        data: { eventId: one.eventId, slotId: one.slotId!, stayId: one.stayId, description: one.details ? `${one.title} — ${one.details}`.slice(0, 2000) : one.title, severity: "NOT_SURE", source: "TEAM", reporterName: one.reportedBy, createdById: ctx.session.user.id },
      });
      const moved = one.status === "OPEN" ? ("IN_PROGRESS" as const) : null;
      await tx.opsCase.update({ where: { id: input.id }, data: { defectId: defect.id, ...(moved && { status: moved }) } });
      await tx.opsCaseNote.create({ data: { caseId: input.id, text: "Made a defect, to judge and fix on the Defects view.", status: moved, byId: ctx.session.user.id } });
      await logAudit(tx, { actorId: ctx.session.user.id, entity: "Event", entityId: one.eventId, summary: `Call log — ${one.title}: made a defect` });
    });
    return { ok: true };
  }),
});
