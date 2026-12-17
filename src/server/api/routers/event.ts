import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { dayKey, parseDay } from "~/lib/dates";
import { eventPeriodProblem } from "~/lib/event-periods";
import { formatRange } from "~/lib/format";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { logAudit, logFieldChanges } from "~/server/audit";

const eventInput = z.object({
  name: z.string().min(1, "An event needs a name"),
  city: z.string().optional(),
  country: z.string().optional(),
  startDate: z.date(),
  endDate: z.date(),
  status: z.enum(["PLANNING", "ACTIVE", "CLOSED"]).default("PLANNING"),
  /** The currency its hotels quote in (doc §2.3). */
  currency: z.string().length(3).optional(),
  /** What invoices call it ("SOL28") and its AbaNinja product ("D0008") — doc §7.2. */
  invoiceCode: z.string().trim().max(40).optional(),
  abaninjaProductCode: z.string().trim().max(40).optional(),
  /** Travel times by bike on the map (doc §3.8). */
  travelByBike: z.boolean().optional(),
});

export const eventRouter = createTRPCRouter({
  list: protectedProcedure.query(({ ctx }) =>
    ctx.db.event.findMany({
      orderBy: { startDate: "asc" },
      include: {
        // The places distances are measured to (doc §3.7), named under the event.
        placesOfInterest: {
          where: { OR: [{ layer: { measured: true } }, { layerId: null, category: "VENUE" }] },
          orderBy: { name: "asc" },
          select: { id: true, name: true },
        },
        _count: { select: { scoutingEntries: true, roomNights: true } },
      },
    }),
  ),

  /**
   * The Events page (the owner 2026-12-03: "welcome to We Lodge OS — which event are you on"):
   * each event with the points its little map is drawn from — the properties on its board and
   * its venues — and what it holds.
   */
  home: protectedProcedure.query(async ({ ctx }) => {
    const events = await ctx.db.event.findMany({
      orderBy: { startDate: "asc" },
      select: {
        id: true,
        name: true,
        city: true,
        country: true,
        startDate: true,
        endDate: true,
        status: true,
        placesOfInterest: {
          where: { OR: [{ layer: { measured: true } }, { layerId: null, category: "VENUE" }] },
          select: { latitude: true, longitude: true },
        },
        scoutingEntries: { select: { status: true, property: { select: { latitude: true, longitude: true } } } },
        _count: { select: { roomNights: true, salesRequests: true } },
      },
    });
    return events.map(({ scoutingEntries, placesOfInterest, ...event }) => ({
      ...event,
      properties: scoutingEntries.length,
      shortlisted: scoutingEntries.filter((entry) => entry.status === "SHORTLISTED").length,
      venues: placesOfInterest.map((place) => [place.latitude, place.longitude] as const),
      points: scoutingEntries
        .filter((entry) => entry.status !== "REJECTED" && entry.property.latitude !== null && entry.property.longitude !== null)
        .map((entry) => [entry.property.latitude!, entry.property.longitude!] as const),
    }));
  }),

  byId: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(({ ctx, input }) =>
      ctx.db.event.findUnique({
        where: { id: input.id },
        include: {
          placesOfInterest: {
            orderBy: [{ category: "asc" }, { name: "asc" }],
            include: { layer: { select: { id: true, name: true, color: true, measured: true } } },
          },
          mapLayers: {
            orderBy: [{ position: "asc" }, { name: "asc" }],
            select: { id: true, name: true, color: true, measured: true, groupedWith: true },
          },
          projectLead: { select: { id: true, name: true, email: true } },
          accommodationManagers: { select: { id: true, name: true, email: true }, orderBy: { name: "asc" } },
          periods: { orderBy: { startDate: "asc" } },
        },
      }),
    ),

  /** The event's named periods (doc §3.10), in date order, as days: none for most events. */
  periods: protectedProcedure.input(z.object({ eventId: z.string() })).query(async ({ ctx, input }) =>
    (await ctx.db.eventPeriod.findMany({ where: { eventId: input.eventId }, orderBy: { startDate: "asc" } })).map((period) => ({
      id: period.id,
      name: period.name,
      from: dayKey(period.startDate),
      to: dayKey(period.endDate),
    })),
  ),

  /**
   * Set the event's periods (doc §3.10) — the whole list at once, as edited.
   * Named, each with its first night and check-out day; they may leave gaps,
   * never overlap. Rates already recorded are not touched.
   */
  savePeriods: protectedProcedure
    .input(
      z.object({
        eventId: z.string(),
        periods: z
          .array(z.object({ name: z.string().trim().min(1).max(80), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }))
          .max(20),
      }),
    )
    .mutation(({ ctx, input }) => {
      const problem = eventPeriodProblem(input.periods);
      if (problem) throw new TRPCError({ code: "BAD_REQUEST", message: problem });
      return ctx.db.$transaction(async (tx) => {
        const words = (periods: { name: string; startDate: Date; endDate: Date }[]) =>
          periods
            .slice()
            .sort((a, b) => a.startDate.getTime() - b.startDate.getTime())
            .map((period) => `${period.name} ${formatRange(period.startDate, period.endDate)}`)
            .join("; ") || "none";
        const before = await tx.eventPeriod.findMany({ where: { eventId: input.eventId } });
        await tx.eventPeriod.deleteMany({ where: { eventId: input.eventId } });
        const after = input.periods.map((period) => ({ eventId: input.eventId, name: period.name.trim(), startDate: parseDay(period.from), endDate: parseDay(period.to) }));
        if (after.length) await tx.eventPeriod.createMany({ data: after });
        if (words(before) !== words(after)) {
          await logAudit(tx, { actorId: ctx.session.user.id, entity: "Event", entityId: input.eventId, summary: "Periods changed", changes: `${words(before)} → ${words(after)}` });
        }
        return { ok: true };
      });
    }),

  /**
   * The event's team (doc §2.3): its project lead, and its accommodation
   * managers — who are given each new sales request's sourcing task (§4.11).
   */
  setTeam: protectedProcedure
    .input(z.object({ id: z.string(), projectLeadId: z.string().nullable(), accommodationManagerIds: z.array(z.string()).max(50) }))
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const name = (person: { name: string | null; email: string | null } | null) => (person ? (person.name ?? person.email ?? "") : "nobody");
        const select = { projectLead: { select: { name: true, email: true } }, accommodationManagers: { select: { name: true, email: true } } } as const;
        const before = await tx.event.findUniqueOrThrow({ where: { id: input.id }, include: select });
        const after = await tx.event.update({
          where: { id: input.id },
          data: { projectLeadId: input.projectLeadId, accommodationManagers: { set: input.accommodationManagerIds.map((id) => ({ id })) } },
          include: select,
        });
        const managers = (event: typeof before) => event.accommodationManagers.map(name).sort().join(", ") || "nobody";
        const changes = [
          name(before.projectLead) !== name(after.projectLead) ? `Project lead: ${name(before.projectLead)} → ${name(after.projectLead)}` : null,
          managers(before) !== managers(after) ? `Accommodation managers: ${managers(before)} → ${managers(after)}` : null,
        ]
          .filter(Boolean)
          .join("\n");
        if (changes) await logAudit(tx, { actorId: ctx.session.user.id, entity: "Event", entityId: input.id, summary: "Team changed", changes });
        return after;
      }),
    ),

  create: protectedProcedure
    .input(eventInput)
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const event = await tx.event.create({
          data: {
            ...input,
            city: input.city?.trim() || null,
            country: input.country?.trim() || null,
          },
        });
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "Event",
          entityId: event.id,
          summary: "Created",
        });
        return event;
      }),
    ),

  /**
   * Delete an event (the owner 2026-12-03, from the Events page) — only one that holds no business:
   * no rooms, contracts, sales requests, rate cards, money, rooming lists, inspections or
   * contractors. Its board, places, periods and layers go with it; the properties themselves,
   * and any visit reports, tasks and artifacts, stay (no longer tied to it). Anything bigger is
   * closed instead (status Closed), so the record stays.
   */
  delete: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const event = await ctx.db.event.findUnique({
      where: { id: input.id },
      select: {
        name: true,
        _count: {
          select: {
            roomNights: true,
            contracts: true,
            salesRequests: true,
            rateCards: true,
            ledger: true,
            roomingVersions: true,
            roomingSubmissions: true,
            inspections: true,
            defects: true,
            contractors: true,
          },
        },
      },
    });
    if (!event) throw new TRPCError({ code: "NOT_FOUND", message: "That event is already gone." });
    const c = event._count;
    const holds = [
      [c.roomNights, "room-night", "room-nights"],
      [c.contracts, "contract", "contracts"],
      [c.salesRequests, "sales request", "sales requests"],
      [c.rateCards, "rate card", "rate cards"],
      [c.ledger, "payment record", "payment records"],
      [c.roomingVersions + c.roomingSubmissions, "rooming list version", "rooming list versions"],
      [c.inspections + c.defects, "inspection or defect", "inspections and defects"],
      [c.contractors, "contractor", "contractors"],
    ] as const;
    const blocking = holds.filter(([n]) => n > 0).map(([n, one, many]) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`);
    if (blocking.length) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: `${event.name} can't be deleted: it holds ${blocking.join(", ")}. Set its status to Closed instead (Edit), so the record stays.`,
      });
    }
    await ctx.db.$transaction(async (tx) => {
      await tx.event.delete({ where: { id: input.id } });
      await logAudit(tx, { actorId: ctx.session.user.id, entity: "Event", entityId: input.id, summary: `Event deleted: ${event.name}` });
    });
    return { ok: true };
  }),

  update: protectedProcedure
    .input(eventInput.extend({ id: z.string() }))
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const { id, ...data } = input;
        const before = await tx.event.findUniqueOrThrow({ where: { id } });
        const updated = await tx.event.update({
          where: { id },
          data: { ...data, invoiceCode: data.invoiceCode === undefined ? undefined : data.invoiceCode || null, abaninjaProductCode: data.abaninjaProductCode === undefined ? undefined : data.abaninjaProductCode.toUpperCase() || null },
        });
        await logFieldChanges(
          tx,
          { actorId: ctx.session.user.id, entity: "Event", entityId: id, summary: "Updated" },
          before,
          updated,
          [
            { key: "name", label: "Name" },
            { key: "city", label: "City" },
            { key: "country", label: "Country" },
            { key: "startDate", label: "Start date" },
            { key: "endDate", label: "End date" },
            { key: "status", label: "Status" },
            { key: "currency", label: "Currency" },
            { key: "invoiceCode", label: "Invoice code" },
            { key: "abaninjaProductCode", label: "AbaNinja product code" },
            { key: "travelByBike", label: "Travel times by bike" },
          ],
        );
        return updated;
      }),
    ),
});
