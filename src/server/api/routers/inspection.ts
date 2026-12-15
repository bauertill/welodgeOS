import { Prisma, type PropertyType } from "generated/prisma";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { dayKey, parseDay } from "~/lib/dates";
import { formatDate } from "~/lib/format";
import { blocksCheckIn, checklistInput, compareCheckout, compareUnits, defectHeadline, newId, type SheetAnswer, readChecklist, readinessOf, standardChecklist, withItem, type ChecklistSection } from "~/lib/inspections";
import { isApartmentLike } from "~/lib/scouting";
import { taskRouter } from "~/server/api/routers/task";
import { createCallerFactory, createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { followDefect } from "~/server/ops-cases";
import { logAudit } from "~/server/audit";
import { notify } from "~/server/notify";

/**
 * Apartment inspections and defects (doc §6.10, Phase 3 step 3): the standard
 * checklists, each room type's own, planning an inspection (with the
 * inspector's task), walking it on a phone, the defects it finds, the tasks
 * that fix them and the check that they are fixed. Apartments by default; any
 * other property — a hotel we will inspect fully — once the team adds it.
 */

const person = { select: { id: true, name: true, email: true } } as const;
const severityRank = (severity: string) => ["BEFORE_CHECK_IN", "NOT_SURE", "MUST_FIX", "DOCUMENT"].indexOf(severity);
const photoInput = z.object({ url: z.string().min(1).max(2000), name: z.string().max(300).nullish() });
const severity = z.enum(["BEFORE_CHECK_IN", "MUST_FIX", "DOCUMENT", "NOT_SURE"]);
const taskCaller = createCallerFactory(taskRouter);
/** A calendar day as the forms send it — "2026-07-08", or empty. */
const optionalDay = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "That date does not look right").optional();
const asDay = (value: string | undefined) => (value ? parseDay(value) : null);

type Db = Prisma.TransactionClient;

/** The standard checklists — the first is made from the EXPO Osaka sheets the first time anyone looks. */
async function templates(db: Db) {
  const rows = await db.checklistTemplate.findMany({ orderBy: [{ isDefault: "desc" }, { name: "asc" }], include: { updatedBy: person } });
  if (rows.length) return rows;
  await db.checklistTemplate.create({ data: { name: "Standard apartment", sections: standardChecklist(), isDefault: true } });
  return db.checklistTemplate.findMany({ orderBy: [{ isDefault: "desc" }, { name: "asc" }], include: { updatedBy: person } });
}

/** The standard checklist — the one marked standard. */
async function standardSections(db: Db): Promise<ChecklistSection[]> {
  const all = await templates(db);
  return readChecklist((all.find((one) => one.isDefault) ?? all[0])?.sections);
}

/** A property's checklist: its own copy, else the standard one. */
async function propertyChecklist(db: Db, propertyId: string): Promise<{ own: boolean; sections: ChecklistSection[] }> {
  const property = await db.property.findUniqueOrThrow({ where: { id: propertyId }, select: { checklist: true } });
  const own = readChecklist(property.checklist);
  return own.length ? { own: true, sections: own } : { own: false, sections: await standardSections(db) };
}

/**
 * Put one item on a checklist (doc §6.10): the room type's own, if it has one, else the property's
 * — and on the inspections there planned but not started, which have not been walked yet. Used for
 * an inspector's approved suggestion and for what a contract puts in each unit (§7.1). An item
 * already there, by its id, is not added twice.
 */
export async function addToChecklist(
  tx: Db,
  where: { propertyId: string; categoryId: string | null },
  kind: ChecklistSection["kind"],
  area: string,
  item: { id: string; label: string; expected: number | null },
) {
  const has = (sections: ChecklistSection[]) => sections.some((section) => section.items.some((it) => it.id === item.id));
  const category = where.categoryId ? await tx.roomCategory.findUnique({ where: { id: where.categoryId }, select: { checklist: true } }) : null;
  const roomTypeOwn = readChecklist(category?.checklist);
  const onRoomType = Boolean(where.categoryId && roomTypeOwn.length);
  if (onRoomType) {
    if (!has(roomTypeOwn)) await tx.roomCategory.update({ where: { id: where.categoryId! }, data: { checklist: withItem(roomTypeOwn, kind, area, item) } });
  } else {
    const current = await propertyChecklist(tx, where.propertyId);
    if (!has(current.sections)) await tx.property.update({ where: { id: where.propertyId }, data: { checklist: withItem(current.sections, kind, area, item) } });
  }
  const planned = await tx.inspection.findMany({
    where: { status: "PLANNED", slot: onRoomType ? { categoryId: where.categoryId! } : { category: { propertyId: where.propertyId } } },
    select: { id: true, checklist: true },
  });
  for (const one of planned) {
    const sections = readChecklist(one.checklist);
    if (has(sections)) continue;
    await tx.inspection.update({ where: { id: one.id }, data: { checklist: withItem(sections, kind, area, item) } });
  }
}

/**
 * The checklist a room of this room type is inspected with (doc §6.10): the room type's own,
 * else its property's own copy, else the standard one.
 */
async function checklistFor(db: Db, categoryId: string): Promise<ChecklistSection[]> {
  const category = await db.roomCategory.findUniqueOrThrow({ where: { id: categoryId }, select: { checklist: true, propertyId: true } });
  const own = readChecklist(category.checklist);
  if (own.length) return own;
  return (await propertyChecklist(db, category.propertyId)).sections;
}

/**
 * The checklist item each defect was found on, by its name on that inspection — so a defect written
 * "Missing" still says what is missing (doc §6.10).
 */
async function itemLabels(db: Db, defects: { id: string; inspectionId: string | null; itemId: string | null }[]) {
  const ids = [...new Set(defects.filter((defect) => defect.inspectionId && defect.itemId).map((defect) => defect.inspectionId!))];
  const inspections = ids.length ? await db.inspection.findMany({ where: { id: { in: ids } }, select: { id: true, checklist: true } }) : [];
  const items = new Map(inspections.map((one) => [one.id, new Map(readChecklist(one.checklist).flatMap((section) => section.items.map((item) => [item.id, item.label] as const)))]));
  return new Map(defects.map((defect) => [defect.id, (defect.inspectionId && defect.itemId && items.get(defect.inspectionId)?.get(defect.itemId)) || null]));
}

/** Defects as they read: the item first where the words do not name it. */
export async function withHeadlines<T extends { id: string; inspectionId: string | null; itemId: string | null; description: string }>(db: Db, defects: T[]) {
  const labels = await itemLabels(db, defects);
  return defects.map((defect) => ({ ...defect, item: labels.get(defect.id) ?? null, headline: defectHeadline(defect.description, labels.get(defect.id)) }));
}

/**
 * A defect found on a checklist item, checked as fixed: the item on its inspection sheet reads as it
 * now is (the owner 2026-11-29: "which should also update the room inspection sheet") — working, or
 * as many as there should be. The defect keeps the history of what was wrong.
 */
async function sheetShowsFixed(db: Db, defect: { inspectionId: string | null; itemId: string | null }) {
  if (!defect.inspectionId || !defect.itemId) return;
  const inspection = await db.inspection.findUnique({ where: { id: defect.inspectionId }, select: { checklist: true } });
  const section = readChecklist(inspection?.checklist).find((one) => one.items.some((item) => item.id === defect.itemId));
  const item = section?.items.find((one) => one.id === defect.itemId);
  if (!section || !item) return;
  const answer = section.kind === "facility" ? { ok: true } : item.expected !== null ? { ok: true, count: item.expected } : null;
  if (!answer) return;
  await db.inspectionResult.upsert({
    where: { inspectionId_itemId: { inspectionId: defect.inspectionId, itemId: defect.itemId } },
    create: { inspectionId: defect.inspectionId, itemId: defect.itemId, ...answer },
    update: { ...answer, notApplicable: false },
  });
}

/** Whether this person approves checklist suggestions — and so may change who does. */
async function approves(db: Db, userId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { approvesChecklists: true } });
  return user?.approvesChecklists === true;
}

/** "Bay Wheel · Apt 1203", "Hotel Carmel · Room 204" — the building's own number when known, else ours. */
export const unitName = (slot: { slotNumber: number; unitNumber: string | null; category: { name: string; property: { name: string; type?: PropertyType } } }) =>
  `${slot.category.property.name} · ${slot.unitNumber ? `${slot.category.property.type && !isApartmentLike(slot.category.property.type) ? "Room" : "Apt"} ${slot.unitNumber}` : `${slot.category.name} #${slot.slotNumber}`}`;

/** Whether a property's rooms are inspected at an event: the team's choice, else by kind — apartments yes. */
// Every property where we hold rooms, hotels too (the owner 2026-11-29: "lets include all properties with bookings
// off the bat"), until the team says *No inspections needed*.
const inspected = (_type: PropertyType, choice: boolean | null | undefined) => choice ?? true;

/**
 * Each room's arrivals at the event (doc §6.10): the check-ins on the rooming list, else the first night
 * we hold it — what an inspection is planned against.
 */
async function arrivalsFor(db: Db, eventId: string, slotIds: string[]) {
  const [stays, nights] = await Promise.all([
    db.roomingStay.findMany({ where: { slotId: { in: slotIds }, removedAt: null, salesRequest: { eventId } }, select: { slotId: true, checkIn: true }, orderBy: { checkIn: "asc" } }),
    db.roomNight.groupBy({ by: ["slotId"], where: { eventId, slotId: { in: slotIds }, OR: [{ acquisitionState: "BOUGHT" }, { salesState: "SOLD" }] }, _min: { date: true } }),
  ]);
  const first = new Map(nights.map((night) => [night.slotId, night._min.date]));
  return new Map(
    slotIds.map((slotId) => {
      const own = [...new Set(stays.filter((stay) => stay.slotId === slotId).map((stay) => stay.checkIn.getTime()))].map((time) => new Date(time));
      const fallback = first.get(slotId);
      return [slotId, own.length ? own : fallback ? [fallback] : []] as const;
    }),
  );
}

export const slotSelect = {
  id: true,
  slotNumber: true,
  unitNumber: true,
  category: { select: { id: true, name: true, property: { select: { id: true, name: true, type: true } } } },
} as const;

/** A history line on the apartment's property (doc §2.15): every step of an inspection is in the Activity log. */
async function logOnUnit(db: Db, actorId: string, slot: Parameters<typeof unitName>[0] & { category: { property: { id: string } } }, what: string, changes?: string | null) {
  await logAudit(db, { actorId, entity: "Property", entityId: slot.category.property.id, summary: `${what} — ${unitName(slot)}`, changes: changes ?? null });
}
const inspectionSlot = async (db: Db, inspectionId: string) =>
  (await db.inspection.findUniqueOrThrow({ where: { id: inspectionId }, select: { kind: true, slot: { select: slotSelect } } }));
const defectSlot = async (db: Db, defectId: string) =>
  (await db.defect.findUniqueOrThrow({ where: { id: defectId }, select: { description: true, severity: true, slot: { select: slotSelect } } }));
const SEVERITY_WORDS: Record<string, string> = { BEFORE_CHECK_IN: "fix before check-in", MUST_FIX: "must fix", DOCUMENT: "to document", NOT_SURE: "not sure" };

/** A task type by name, made the first time it is needed. */
async function taskType(db: Db, name: string) {
  const existing = await db.taskType.findFirst({ where: { name: { equals: name, mode: "insensitive" } } });
  return existing ?? db.taskType.create({ data: { name } });
}

/**
 * A property with no inspections needed (doc §6.10, the owner 2026-11-30: "we need to call the hotel the
 * day before to make sure the rooming list matches if we can't go there, otherwise we need to go to the
 * hotel and double check"): for each arrival day to come, a task the day before for whoever looks after
 * the property — confirm the rooming list with the hotel.
 */
type CallerCtx = Exclude<Parameters<typeof taskCaller>[0], () => unknown> & { session: { user: { id: string } } };
async function confirmationTasks(ctx: CallerCtx, eventId: string, propertyId: string) {
  const db = ctx.db;
  const [property, entry, event] = await Promise.all([
    db.property.findUniqueOrThrow({ where: { id: propertyId }, select: { name: true } }),
    db.scoutingEntry.findUnique({ where: { eventId_propertyId: { eventId, propertyId } }, select: { accountManagerId: true } }),
    db.event.findUnique({ where: { id: eventId }, select: { projectLeadId: true } }),
  ]);
  const [stays, firsts] = await Promise.all([
    db.roomingStay.findMany({ where: { removedAt: null, salesRequest: { eventId }, slot: { category: { propertyId } } }, select: { slotId: true, checkIn: true } }),
    db.roomNight.groupBy({ by: ["slotId"], where: { eventId, slot: { category: { propertyId, kind: "ROOM" } }, OR: [{ acquisitionState: "BOUGHT" }, { salesState: "SOLD" }] }, _min: { date: true } }),
  ]);
  const days = new Map<string, number>();
  const withStays = new Set(stays.map((stay) => stay.slotId));
  for (const stay of stays) days.set(dayKey(stay.checkIn), (days.get(dayKey(stay.checkIn)) ?? 0) + 1);
  for (const night of firsts) if (!withStays.has(night.slotId) && night._min.date) days.set(dayKey(night._min.date), (days.get(dayKey(night._min.date)) ?? 0) + 1);
  const today = dayKey(new Date());
  const type = await taskType(db, "Hotel contact");
  const who = entry?.accountManagerId ?? event?.projectLeadId ?? ctx.session.user.id;
  for (const [day, rooms] of days) {
    if (day < today) continue;
    const existing = await db.roomingListCheck.findUnique({ where: { eventId_propertyId_arrivalDay: { eventId, propertyId, arrivalDay: parseDay(day) } } });
    if (existing?.taskId || existing?.confirmedAt) continue;
    const dayBefore = dayKey(new Date(parseDay(day).getTime() - 864e5));
    const task = await taskCaller(ctx).create({
      title: `Confirm the rooming list with ${property.name} — ${rooms} ${rooms === 1 ? "room" : "rooms"} arriving ${formatDate(parseDay(day))}`,
      details: `${property.name} needs no inspection from us. The day before the guests arrive, call the hotel to make sure the rooming list matches — or, if you can, go there and check. Then mark it confirmed on the event's Operations, Pre-Inspections.`,
      deadline: dayBefore < today ? today : dayBefore,
      typeId: type.id,
      assigneeIds: who ? [who] : [],
      eventId,
      propertyId,
    });
    await db.roomingListCheck.upsert({
      where: { eventId_propertyId_arrivalDay: { eventId, propertyId, arrivalDay: parseDay(day) } },
      create: { eventId, propertyId, arrivalDay: parseDay(day), taskId: task.id },
      update: { taskId: task.id },
    });
  }
}

/** A check-out inspection's differences from the room as the guests found it (doc §6.12). */
async function findingsFor(db: Db, inspection: { id: string; baselineId: string | null; checklist: unknown; eventId: string; slotId: string }) {
  const [before, after, defects] = await Promise.all([
    inspection.baselineId ? db.inspectionResult.findMany({ where: { inspectionId: inspection.baselineId } }) : [],
    db.inspectionResult.findMany({ where: { inspectionId: inspection.id } }),
    db.defect.findMany({ where: { inspectionId: inspection.id }, orderBy: { createdAt: "asc" } }),
  ]);
  const answers = (rows: { itemId: string; ok: boolean | null; count: number | null; notApplicable: boolean }[]) => new Map(rows.map((row) => [row.itemId, { ok: row.ok, count: row.count, notApplicable: row.notApplicable }]));
  const read = await withHeadlines(db, defects);
  return { findings: compareCheckout(readChecklist(inspection.checklist), answers(before), answers(after), read), defects: read };
}

/** The room as the guests found it: the latest finished inspection of the room at the event, not this stay's check-out. */
async function baselineFor(db: Db, eventId: string, slotId: string, stayId: string) {
  return db.inspection.findFirst({
    where: { eventId, slotId, status: "DONE", NOT: { kind: "CHECK_OUT", stayId } },
    orderBy: { finishedAt: "desc" },
    select: { id: true, checklist: true, finishedAt: true },
  });
}

export const inspectionRouter = createTRPCRouter({
  // --- The standard checklists -------------------------------------------------------

  templates: protectedProcedure.query(({ ctx }) => ctx.db.$transaction((tx) => templates(tx))),

  saveTemplate: protectedProcedure
    .input(z.object({ id: z.string().optional(), name: z.string().trim().min(1, "Give the checklist a name.").max(100), sections: checklistInput }))
    .mutation(async ({ ctx, input }) => {
      const clash = await ctx.db.checklistTemplate.findFirst({ where: { name: { equals: input.name, mode: "insensitive" }, ...(input.id && { id: { not: input.id } }) } });
      if (clash) throw new TRPCError({ code: "BAD_REQUEST", message: `There is already a checklist called "${input.name}".` });
      const data = { name: input.name, sections: input.sections, updatedById: ctx.session.user.id };
      const row = input.id ? await ctx.db.checklistTemplate.update({ where: { id: input.id }, data }) : await ctx.db.checklistTemplate.create({ data });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "ChecklistTemplate", entityId: row.id, summary: `${input.id ? "Checklist changed" : "Checklist added"}: ${row.name}` });
      return row;
    }),

  setDefaultTemplate: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    await ctx.db.$transaction([
      ctx.db.checklistTemplate.updateMany({ data: { isDefault: false } }),
      ctx.db.checklistTemplate.update({ where: { id: input.id }, data: { isDefault: true } }),
    ]);
    const row = await ctx.db.checklistTemplate.findUniqueOrThrow({ where: { id: input.id }, select: { name: true } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "ChecklistTemplate", entityId: input.id, summary: `Standard checklist is now ${row.name}` });
  }),

  removeTemplate: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const row = await ctx.db.checklistTemplate.findUniqueOrThrow({ where: { id: input.id } });
    if (row.isDefault) throw new TRPCError({ code: "BAD_REQUEST", message: "This is the standard checklist — make another the standard first." });
    await ctx.db.checklistTemplate.delete({ where: { id: input.id } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "ChecklistTemplate", entityId: row.id, summary: `Checklist removed: ${row.name}` });
  }),

  /** A room type's checklist: its own if adjusted, else the standard one it would use. */
  roomTypeChecklist: protectedProcedure.input(z.object({ categoryId: z.string() })).query(async ({ ctx, input }) => {
    const category = await ctx.db.roomCategory.findUniqueOrThrow({ where: { id: input.categoryId }, select: { name: true, checklist: true, propertyId: true, property: { select: { name: true } } } });
    const own = readChecklist(category.checklist);
    const property = own.length ? null : await ctx.db.$transaction((tx) => propertyChecklist(tx, category.propertyId));
    return {
      name: category.name,
      property: category.property.name,
      own: own.length > 0,
      /** What it falls back on: the property's own copy, or the standard one. */
      from: property?.own ? ("property" as const) : ("standard" as const),
      sections: own.length ? own : property!.sections,
    };
  }),

  /** A property's own checklist (doc §6.10) — the standard one until it is changed. */
  propertyChecklist: protectedProcedure.input(z.object({ propertyId: z.string() })).query(async ({ ctx, input }) => {
    const property = await ctx.db.property.findUniqueOrThrow({ where: { id: input.propertyId }, select: { name: true } });
    return { name: property.name, ...(await ctx.db.$transaction((tx) => propertyChecklist(tx, input.propertyId))) };
  }),

  /** Change a property's own checklist — or, with none, put it back to the standard one. Inspections already planned keep theirs. */
  setPropertyChecklist: protectedProcedure.input(z.object({ propertyId: z.string(), sections: checklistInput.nullable() })).mutation(async ({ ctx, input }) => {
    const row = await ctx.db.property.update({
      where: { id: input.propertyId },
      data: { checklist: input.sections?.length ? input.sections : Prisma.DbNull },
      select: { name: true },
    });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.propertyId, summary: input.sections?.length ? `Inspection checklist changed for ${row.name}` : `Inspection checklist for ${row.name} back to the standard one` });
  }),

  // --- Suggestions from the inspectors, and who approves them ----------------------------

  /** Who approves checklist suggestions, and whether I do. */
  approvers: protectedProcedure.query(async ({ ctx }) => {
    const people = await ctx.db.user.findMany({ where: { approvesChecklists: true }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" } });
    return { people, me: people.some((one) => one.id === ctx.session.user.id) };
  }),

  /** Give someone the say over checklist suggestions, or take it away — only someone who has it may. */
  setApprover: protectedProcedure.input(z.object({ userId: z.string(), on: z.boolean() })).mutation(async ({ ctx, input }) => {
    if (!(await approves(ctx.db, ctx.session.user.id))) throw new TRPCError({ code: "FORBIDDEN", message: "Only someone who approves checklist suggestions can change who does." });
    if (!input.on && (await ctx.db.user.count({ where: { approvesChecklists: true } })) <= 1) throw new TRPCError({ code: "BAD_REQUEST", message: "Someone has to approve suggestions — add another person first." });
    const user = await ctx.db.user.update({ where: { id: input.userId }, data: { approvesChecklists: input.on }, select: { name: true, email: true } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "User", entityId: input.userId, summary: `${user.name ?? user.email} ${input.on ? "now approves" : "no longer approves"} checklist suggestions` });
  }),

  /**
   * An item the checklist does not have, found on the inspection — dessert forks, a second TV —
   * with how many. Counted on this inspection straight away; added to the property's checklist
   * once someone who approves checklists says yes.
   */
  suggestItem: protectedProcedure
    .input(
      z.object({
        inspectionId: z.string(),
        kind: z.enum(["facility", "inventory"]),
        area: z.string().trim().min(1, "Say which area it is in.").max(100),
        label: z.string().trim().min(1, "Say what it is.").max(200),
        expected: z.number().int().min(0).max(999).nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const inspection = await ctx.db.inspection.findUniqueOrThrow({ where: { id: input.inspectionId }, select: { status: true, checklist: true, eventId: true, slot: { select: slotSelect } } });
      if (inspection.status !== "IN_PROGRESS") throw new TRPCError({ code: "BAD_REQUEST", message: "Items are suggested while the inspection is under way." });
      const itemId = newId();
      const suggestion = await ctx.db.checklistSuggestion.create({
        data: {
          inspectionId: input.inspectionId,
          propertyId: inspection.slot.category.property.id,
          categoryId: inspection.slot.category.id,
          itemId,
          kind: input.kind,
          area: input.area,
          label: input.label,
          expected: input.kind === "inventory" ? input.expected : null,
          suggestedById: ctx.session.user.id,
        },
      });
      const sections = withItem(readChecklist(inspection.checklist), input.kind, input.area, { id: itemId, label: input.label, expected: suggestion.expected, suggestionId: suggestion.id });
      await ctx.db.inspection.update({ where: { id: input.inspectionId }, data: { checklist: sections } });
      if (input.kind === "inventory" && input.expected !== null) {
        // Found there, so counted there: as many as it should have.
        await ctx.db.inspectionResult.create({ data: { inspectionId: input.inspectionId, itemId, count: input.expected, ok: true } });
      }
      const approvers = await ctx.db.user.findMany({ where: { approvesChecklists: true }, select: { id: true } });
      await notify(ctx.db, {
        to: approvers.map((one) => one.id),
        actorId: ctx.session.user.id,
        kind: "CHECKLIST_SUGGESTION",
        title: `Suggested for ${inspection.slot.category.property.name}'s checklist: ${input.label}${suggestion.expected !== null ? ` (${suggestion.expected})` : ""}`,
        body: `${input.area} · ${input.kind === "facility" ? "Facility check" : "Inventory"} — to approve or decline on the event's Operations, Defects view.`,
        link: `/events/${inspection.eventId}/operations/defects`,
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: suggestion.propertyId, summary: `Suggested for the inspection checklist: ${input.label} (${input.area})` });
      return suggestion;
    }),

  /**
   * Take a suggested item off again while it waits (Ami, 2026-12-11: "I added the item to the wrong
   * section but there is no button to delete"): off this inspection, with what was ticked or counted
   * for it, and the suggestion withdrawn — by whoever suggested it, or someone who approves them.
   */
  withdrawSuggestion: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const suggestion = await ctx.db.checklistSuggestion.findUniqueOrThrow({ where: { id: input.id }, include: { inspection: { select: { id: true, status: true, checklist: true } } } });
    if (suggestion.status !== "PENDING") throw new TRPCError({ code: "BAD_REQUEST", message: "This suggestion has already been decided." });
    if (suggestion.inspection.status !== "IN_PROGRESS") throw new TRPCError({ code: "BAD_REQUEST", message: "Items are taken off while the inspection is under way." });
    if (suggestion.suggestedById !== ctx.session.user.id && !(await approves(ctx.db, ctx.session.user.id)))
      throw new TRPCError({ code: "FORBIDDEN", message: "Only whoever suggested it, or someone who approves suggestions, can take it off." });
    const sections = readChecklist(suggestion.inspection.checklist).map((section) => ({ ...section, items: section.items.filter((item) => item.id !== suggestion.itemId) }));
    await ctx.db.$transaction([
      ctx.db.inspection.update({ where: { id: suggestion.inspectionId }, data: { checklist: sections.filter((section) => section.items.length) } }),
      ctx.db.inspectionResult.deleteMany({ where: { inspectionId: suggestion.inspectionId, itemId: suggestion.itemId } }),
      ctx.db.checklistSuggestion.delete({ where: { id: suggestion.id } }),
    ]);
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: suggestion.propertyId, summary: `Suggestion withdrawn: ${suggestion.label} (${suggestion.area})` });
  }),

  /**
   * Approve a suggestion — onto the checklist its room was inspected with: the room type's own if
   * it has one, else the property's own copy (made from the standard one the first time) — or
   * decline it. The wording and count can be put right on the way.
   */
  decideSuggestion: protectedProcedure
    .input(z.object({ id: z.string(), approve: z.boolean(), label: z.string().trim().min(1).max(200).optional(), expected: z.number().int().min(0).max(999).nullable().optional() }))
    .mutation(async ({ ctx, input }) => {
      if (!(await approves(ctx.db, ctx.session.user.id))) throw new TRPCError({ code: "FORBIDDEN", message: "Only someone who approves checklist suggestions can decide this one." });
      const suggestion = await ctx.db.checklistSuggestion.findUniqueOrThrow({ where: { id: input.id }, include: { property: { select: { name: true } } } });
      if (suggestion.status !== "PENDING") throw new TRPCError({ code: "BAD_REQUEST", message: "This suggestion has already been decided." });
      const label = input.label ?? suggestion.label;
      const expected = suggestion.kind === "inventory" ? (input.expected !== undefined ? input.expected : suggestion.expected) : null;
      await ctx.db.$transaction(async (tx) => {
        if (input.approve) {
          const kind = suggestion.kind === "facility" ? "facility" : "inventory";
          // On the checklist, and on inspections at the property planned but not started — they have not been walked yet.
          await addToChecklist(tx, { propertyId: suggestion.propertyId, categoryId: suggestion.categoryId }, kind, suggestion.area, { id: suggestion.itemId, label, expected });
        }
        await tx.checklistSuggestion.update({
          where: { id: suggestion.id },
          data: { status: input.approve ? "APPROVED" : "DECLINED", label, expected, decidedById: ctx.session.user.id, decidedAt: new Date() },
        });
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "Property",
          entityId: suggestion.propertyId,
          summary: input.approve ? `Added to the inspection checklist: ${label}${expected !== null ? ` (${expected})` : ""}, ${suggestion.area}` : `Suggestion for the inspection checklist declined: ${label}`,
        });
      });
    }),

  /** Adjust a room type's checklist — or, with none, put it back to the standard one. Inspections already planned keep theirs. */
  setRoomTypeChecklist: protectedProcedure.input(z.object({ categoryId: z.string(), sections: checklistInput.nullable() })).mutation(async ({ ctx, input }) => {
    const row = await ctx.db.roomCategory.update({
      where: { id: input.categoryId },
      data: { checklist: input.sections?.length ? input.sections : Prisma.DbNull },
      select: { name: true, propertyId: true },
    });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: row.propertyId, summary: input.sections?.length ? `Inspection checklist adjusted for ${row.name}` : `Inspection checklist for ${row.name} back to the standard one` });
  }),

  // --- An event's apartments -----------------------------------------------------------

  /**
   * Every room we hold at the event to inspect — at an apartment-type property, or
   * any other the team has added — with nights bought from the supplier or sold
   * to a client — with its first
   * check-in, its latest inspection, its defects and where it stands; and the
   * defect inbox: what is open, unjudged or fixed and waiting to be checked.
   */
  overview: protectedProcedure.input(z.object({ eventId: z.string() })).query(async ({ ctx, input }) => {
    const nights = await ctx.db.roomNight.groupBy({
      by: ["slotId"],
      // Rooms only: a parking space is not inspected (doc §3.9).
      where: { eventId: input.eventId, slot: { category: { kind: "ROOM" } }, OR: [{ acquisitionState: "BOUGHT" }, { salesState: "SOLD" }] },
      _min: { date: true },
    });
    const slots = nights.length
      ? await ctx.db.roomSlot.findMany({
          where: { id: { in: nights.map((night) => night.slotId) } },
          select: {
            ...slotSelect,
            roomingStays: { where: { removedAt: null, salesRequest: { eventId: input.eventId } }, select: { checkIn: true, checkOut: true, guests: true, salesRequest: { select: { client: { select: { name: true, shortName: true } } } } }, orderBy: { checkIn: "asc" } },
            inspections: { where: { eventId: input.eventId }, orderBy: { createdAt: "desc" }, take: 1, select: { id: true, status: true, scheduledOn: true, finishedAt: true, inspector: person } },
            defects: { where: { eventId: input.eventId }, select: { severity: true, status: true } },
          },
        })
      : [];
    const firstNight = new Map(nights.map((night) => [night.slotId, night._min.date]));
    // Whose guests arrive, for a room with no rooming list yet: the client its first sold night is sold to.
    const firstSold = await ctx.db.roomNight.findMany({
      where: { eventId: input.eventId, slotId: { in: nights.map((night) => night.slotId) }, salesState: "SOLD" },
      orderBy: { date: "asc" },
      distinct: ["slotId"],
      select: { slotId: true, client: { select: { name: true, shortName: true } } },
    });
    const soldTo = new Map(firstSold.map((night) => [night.slotId, night.client ? (night.client.shortName ?? night.client.name) : null]));
    const entries = await ctx.db.scoutingEntry.findMany({ where: { eventId: input.eventId }, select: { propertyId: true, inspectRooms: true } });
    const choice = new Map(entries.map((entry) => [entry.propertyId, entry.inspectRooms]));
    const isInspected = (slot: (typeof slots)[number]) => inspected(slot.category.property.type, choice.get(slot.category.property.id));
    // Properties where we hold rooms but do not inspect them — a hotel to add.
    const notInspected = new Map<string, { propertyId: string; name: string; kind: "apartment" | "other"; rooms: number }>();
    for (const slot of slots.filter((one) => !isInspected(one))) {
      const property = slot.category.property;
      const row = notInspected.get(property.id) ?? { propertyId: property.id, name: property.name, kind: isApartmentLike(property.type) ? "apartment" : "other", rooms: 0 };
      row.rooms += 1;
      notInspected.set(property.id, row);
    }
    const apartments = slots
      .map((slot) => {
        const latest = slot.inspections[0] ?? null;
        return {
          slotId: slot.id,
          slotNumber: slot.slotNumber,
          unitNumber: slot.unitNumber,
          categoryId: slot.category.id,
          roomType: slot.category.name,
          propertyId: slot.category.property.id,
          property: slot.category.property.name,
          isApartment: isApartmentLike(slot.category.property.type),
          firstCheckIn: slot.roomingStays[0]?.checkIn ?? firstNight.get(slot.id) ?? null,
          /** Every arrival on the rooming list, else the first night held — the calendar's days. */
          arrivals: slot.roomingStays.length ? [...new Set(slot.roomingStays.map((stay) => dayKey(stay.checkIn)))] : firstNight.get(slot.id) ? [dayKey(firstNight.get(slot.id)!)] : [],
          /** The days guests leave — for check-out on the calendar (doc §6.12). */
          departures: slot.roomingStays.map((stay) => dayKey(stay.checkOut)),
          /** Each arrival with whose guests they are — the client — for the calendar (the owner 2026-11-29). */
          arrivalClients: slot.roomingStays.length
            ? slot.roomingStays.map((stay) => ({
                day: dayKey(stay.checkIn),
                client: stay.salesRequest.client.shortName ?? stay.salesRequest.client.name,
                guests: ((stay.guests as { firstName?: string; lastName?: string }[] | null) ?? []).map((guest) => `${guest.firstName ?? ""} ${guest.lastName ?? ""}`.trim()).filter(Boolean),
              }))
            : firstNight.get(slot.id)
              ? [{ day: dayKey(firstNight.get(slot.id)!), client: soldTo.get(slot.id) ?? null, guests: [] as string[] }]
              : [],
          inspection: latest,
          openDefects: slot.defects.filter((defect) => defect.status !== "CHECKED").length,
          blocking: slot.defects.filter(blocksCheckIn).length,
          /** Its property needs no inspections (the hotel checks its own rooms): the room counts as ready. */
          inspected: isInspected(slot),
          readiness: isInspected(slot) ? readinessOf(latest, slot.defects) : ("READY" as const),
        };
      })
      .sort((a, b) => a.property.localeCompare(b.property) || a.roomType.localeCompare(b.roomType) || a.slotNumber - b.slotNumber);

    const inbox = await ctx.db.defect.findMany({
      where: { eventId: input.eventId, OR: [{ status: "FIXED" }, { status: "OPEN", severity: { not: "DOCUMENT" } }] },
      orderBy: [{ createdAt: "asc" }],
      include: { slot: { select: slotSelect }, task: { select: { id: true, title: true, status: true, deadline: true, assignees: person } }, createdBy: person },
    });
    const suggestions = await ctx.db.checklistSuggestion.findMany({
      where: { status: "PENDING", inspection: { eventId: input.eventId } },
      orderBy: { createdAt: "asc" },
      include: { property: { select: { id: true, name: true } }, suggestedBy: person, inspection: { select: { id: true, slot: { select: slotSelect } } } },
    });
    const event = await ctx.db.event.findUnique({ where: { id: input.eventId }, select: { timeZone: true } });
    return {
      timeZone: event?.timeZone ?? null,
      apartments,
      suggestions: suggestions.map((one) => ({ ...one, unit: unitName(one.inspection.slot) })),
      canApprove: await approves(ctx.db, ctx.session.user.id),
      notInspected: [...notInspected.values()].sort((a, b) => a.name.localeCompare(b.name)),
      /**
       * The properties that need no inspections, each with its arrival days and whether the rooming list
       * was confirmed with the hotel for each — called the day before, or checked there.
       */
      confirmations: await (async () => {
        const ids = [...notInspected.keys()];
        if (!ids.length) return [];
        const checks = await ctx.db.roomingListCheck.findMany({ where: { eventId: input.eventId, propertyId: { in: ids } }, include: { confirmedBy: person, task: { select: { id: true, status: true, assignees: person } } } });
        return ids.map((propertyId) => {
          const days = new Map<string, number>();
          for (const room of apartments.filter((one) => one.propertyId === propertyId)) for (const day of room.arrivals) days.set(day, (days.get(day) ?? 0) + 1);
          return {
            propertyId,
            days: [...days.entries()]
              .sort((a, b) => a[0].localeCompare(b[0]))
              .map(([day, rooms]) => {
                const check = checks.find((one) => one.propertyId === propertyId && dayKey(one.arrivalDay) === day);
                return { day, rooms, how: check?.how ?? null, confirmedAt: check?.confirmedAt ?? null, confirmedBy: check?.confirmedBy ?? null, note: check?.note ?? null, task: check?.task ?? null };
              }),
          };
        });
      })(),
      inbox: (await withHeadlines(ctx.db, inbox))
        .map((defect) => ({ ...defect, photos: (defect.photos as { url: string; name?: string | null }[]) ?? [], unit: unitName(defect.slot), propertyId: defect.slot.category.property.id }))
        // By property, then room in the building's order, the most serious first within a room.
        .sort((a, b) => a.slot.category.property.name.localeCompare(b.slot.category.property.name) || compareUnits(a.slot, b.slot) || severityRank(a.severity) - severityRank(b.severity)),
    };
  }),

  /**
   * A property's inspection report at the event (doc §6.10) — to read, print or send: every room
   * we hold there in the building's order, where it stands, its latest inspection (when, by whom,
   * photos, notes, N/A, the speed test) and every defect with its photos and where it is.
   */
  propertyReport: protectedProcedure.input(z.object({ eventId: z.string(), propertyId: z.string() })).query(async ({ ctx, input }) => {
    const [event, property] = await Promise.all([
      ctx.db.event.findUniqueOrThrow({ where: { id: input.eventId }, select: { id: true, name: true } }),
      ctx.db.property.findUniqueOrThrow({ where: { id: input.propertyId }, select: { id: true, name: true, type: true, address: true, city: true, provider: { select: { name: true } } } }),
    ]);
    const held = await ctx.db.roomNight.groupBy({
      by: ["slotId"],
      where: { eventId: input.eventId, slot: { category: { propertyId: input.propertyId, kind: "ROOM" } }, OR: [{ acquisitionState: "BOUGHT" }, { salesState: "SOLD" }] },
      _min: { date: true },
    });
    const slots = await ctx.db.roomSlot.findMany({
      where: { category: { propertyId: input.propertyId }, OR: [{ id: { in: held.map((one) => one.slotId) } }, { inspections: { some: { eventId: input.eventId } } }] },
      select: {
        ...slotSelect,
        inspections: {
          where: { eventId: input.eventId },
          orderBy: { createdAt: "desc" },
          take: 1,
          include: { inspector: person, results: true, photos: { orderBy: { createdAt: "asc" } } },
        },
      },
    });
    const defects = await withHeadlines(
      ctx.db,
      await ctx.db.defect.findMany({
        where: { eventId: input.eventId, slotId: { in: slots.map((slot) => slot.id) } },
        orderBy: { createdAt: "asc" },
        include: { task: { select: { id: true, status: true, deadline: true, assignees: person, type: { select: { name: true } } } }, createdBy: person, checkedBy: person },
      }),
    );
    const rooms = slots
      .map((slot) => {
        const inspection = slot.inspections[0] ?? null;
        const own = defects
          .filter((defect) => defect.slotId === slot.id)
          .map((defect) => ({ ...defect, photos: (defect.photos as { url: string; name?: string | null }[]) ?? [] }))
          .sort((a, b) => severityRank(a.severity) - severityRank(b.severity));
        const checklist = inspection ? readChecklist(inspection.checklist) : [];
        const label = new Map(checklist.flatMap((section) => section.items.map((item) => [item.id, { label: item.label, area: section.area }] as const)));
        const results = inspection?.results ?? [];
        return {
          slotId: slot.id,
          slotNumber: slot.slotNumber,
          unitNumber: slot.unitNumber,
          unit: unitName(slot).split(" · ").slice(1).join(" · "),
          roomType: slot.category.name,
          readiness: readinessOf(inspection, own),
          inspection: inspection && {
            id: inspection.id,
            status: inspection.status,
            scheduledOn: inspection.scheduledOn,
            finishedAt: inspection.finishedAt,
            inspector: inspection.inspector,
            memo: inspection.memo,
            photos: inspection.photos,
            items: checklist.reduce((n, section) => n + section.items.length, 0),
            checked: results.filter((result) => result.ok !== null || result.count !== null || result.notApplicable).length,
            notes: results.filter((result) => result.note).map((result) => ({ ...label.get(result.itemId), note: result.note! })),
            notApplicable: results.filter((result) => result.notApplicable).map((result) => label.get(result.itemId)?.label ?? "An item"),
            speedTests: results.filter((result) => result.downloadMbps !== null || result.uploadMbps !== null || result.screenshotUrl).map((result) => ({ label: label.get(result.itemId)?.label ?? "Speed test", downloadMbps: result.downloadMbps, uploadMbps: result.uploadMbps, screenshotUrl: result.screenshotUrl })),
          },
          defects: own,
        };
      })
      .sort(compareUnits);
    return { event, property: { ...property, isApartment: isApartmentLike(property.type) }, rooms, generatedAt: new Date() };
  }),

  /**
   * Inspect a property's rooms at this event, or stop — a hotel we will inspect fully,
   * or an apartment building we will not. Its inspections and defects are kept either way.
   */
  setInspected: protectedProcedure.input(z.object({ eventId: z.string(), propertyId: z.string(), on: z.boolean() })).mutation(async ({ ctx, input }) => {
    const property = await ctx.db.property.findUniqueOrThrow({ where: { id: input.propertyId }, select: { name: true, type: true } });
    // On is how every property starts; only "no inspections needed" is kept.
    const value = input.on ? null : false;
    await ctx.db.scoutingEntry.upsert({
      where: { eventId_propertyId: { eventId: input.eventId, propertyId: input.propertyId } },
      update: { inspectRooms: value },
      create: { eventId: input.eventId, propertyId: input.propertyId, inspectRooms: value, addedById: ctx.session.user.id },
    });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.propertyId, summary: input.on ? `Rooms at ${property.name} to be inspected before check-in` : `No inspections needed at ${property.name}` });
    if (!input.on) await confirmationTasks(ctx, input.eventId, input.propertyId);
  }),

  /**
   * Plan inspections: who goes, for one room or several, and when — one day for all of them, or
   * each a number of days before its own first arrival (never before today). Each gets its
   * checklist as it stands, and the inspector a task on the board for that day.
   */
  plan: protectedProcedure
    .input(
      z.object({
        eventId: z.string(),
        slotIds: z.array(z.string()).min(1).max(500),
        scheduledOn: optionalDay,
        /** Instead of one day: this many days before each room's first arrival. */
        daysBeforeArrival: z.number().int().min(0).max(90).optional(),
        inspectorId: z.string().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const tasks = taskCaller(ctx);
      const type = await taskType(ctx.db, "Inspection");
      const slots = await ctx.db.roomSlot.findMany({ where: { id: { in: input.slotIds } }, select: slotSelect });
      const arrivals = input.daysBeforeArrival !== undefined ? await arrivalsFor(ctx.db, input.eventId, input.slotIds) : null;
      const today = dayKey(new Date());
      const made: string[] = [];
      for (const slot of slots) {
        let scheduledOn = input.scheduledOn;
        if (arrivals) {
          const arrival = arrivals.get(slot.id)?.[0];
          const day = arrival ? dayKey(new Date(arrival.getTime() - input.daysBeforeArrival! * 864e5)) : today;
          scheduledOn = day < today ? today : day;
        }
        const open = await ctx.db.inspection.findFirst({ where: { eventId: input.eventId, slotId: slot.id, kind: "CHECK_IN", status: { not: "DONE" } }, select: { id: true, taskId: true } });
        const checklist = await ctx.db.$transaction((tx) => checklistFor(tx, slot.category.id));
        const inspection = open
          ? await ctx.db.inspection.update({ where: { id: open.id }, data: { scheduledOn: asDay(scheduledOn), inspectorId: input.inspectorId } })
          : await ctx.db.inspection.create({ data: { eventId: input.eventId, slotId: slot.id, scheduledOn: asDay(scheduledOn), inspectorId: input.inspectorId, checklist, createdById: ctx.session.user.id } });
        const title = `Inspect ${unitName(slot)}`;
        if (open?.taskId) {
          await tasks.update({ id: open.taskId, deadline: scheduledOn ?? "", assigneeIds: input.inspectorId ? [input.inspectorId] : [] });
        } else {
          const task = await tasks.create({
            title,
            details: `Walk it with its checklist on your phone: photos from every angle, tick what works, count what is there, and add a defect for anything not right.\n\nOpen the inspection: /inspections/${inspection.id}`,
            deadline: scheduledOn ?? "",
            typeId: type.id,
            assigneeIds: input.inspectorId ? [input.inspectorId] : [],
            eventId: input.eventId,
            propertyId: slot.category.property.id,
          });
          await ctx.db.inspection.update({ where: { id: inspection.id }, data: { taskId: task.id } });
        }
        await logAudit(ctx.db, {
          actorId: ctx.session.user.id,
          entity: "Property",
          entityId: slot.category.property.id,
          summary: `Inspection planned: ${unitName(slot)}${scheduledOn ? `, ${formatDate(parseDay(scheduledOn))}` : ""}`,
        });
        made.push(inspection.id);
      }
      return { inspectionIds: made };
    }),

  /** One inspection, to walk or read: the checklist, every answer, the photos, and the apartment's defects at the event. */
  byId: protectedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const row = await ctx.db.inspection.findUnique({
      where: { id: input.id },
      include: {
        event: { select: { id: true, name: true } },
        slot: { select: slotSelect },
        inspector: person,
        results: true,
        photos: { orderBy: { createdAt: "asc" } },
        task: { select: { id: true, status: true } },
        suggestions: { select: { id: true, itemId: true, label: true, status: true, decidedBy: person } },
      },
    });
    if (!row) return null;
    const defects = await ctx.db.defect.findMany({
      where: { eventId: row.eventId, slotId: row.slotId },
      orderBy: { createdAt: "asc" },
      include: { task: { select: { id: true, title: true, status: true, assignees: person } }, createdBy: person, checkedBy: person },
    });
    // A check-out inspection shows what each item was when the guests arrived, beside it.
    const baselineResults = row.baselineId ? await ctx.db.inspectionResult.findMany({ where: { inspectionId: row.baselineId } }) : [];
    const stay = row.stayId ? await ctx.db.roomingStay.findUnique({ where: { id: row.stayId }, select: { checkIn: true, checkOut: true, guests: true, salesRequest: { select: { client: { select: { name: true, shortName: true } } } } } }) : null;
    return {
      ...row,
      unit: unitName(row.slot),
      checklist: readChecklist(row.checklist),
      baselineAnswers: Object.fromEntries(baselineResults.map((result) => [result.itemId, { ok: result.ok, count: result.count, notApplicable: result.notApplicable }])) as Record<string, SheetAnswer>,
      stay: stay && {
        checkIn: stay.checkIn,
        checkOut: stay.checkOut,
        client: stay.salesRequest.client.shortName ?? stay.salesRequest.client.name,
        guests: ((stay.guests as { firstName?: string; lastName?: string }[] | null) ?? []).map((guest) => `${guest.firstName ?? ""} ${guest.lastName ?? ""}`.trim()).filter(Boolean),
      },
      defects: (await withHeadlines(ctx.db, defects)).map((defect) => ({ ...defect, photos: (defect.photos as { url: string; name?: string | null }[]) ?? [] })),
      readiness: readinessOf(row, defects),
    };
  }),

  /** On the apartment's page: start walking it. */
  start: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const row = await ctx.db.inspection.findUniqueOrThrow({ where: { id: input.id }, select: { status: true, inspectorId: true, taskId: true } });
    if (row.status !== "PLANNED") return;
    await ctx.db.inspection.update({ where: { id: input.id }, data: { status: "IN_PROGRESS", startedAt: new Date(), inspectorId: row.inspectorId ?? ctx.session.user.id } });
    if (row.taskId) await ctx.db.task.update({ where: { id: row.taskId }, data: { status: "IN_PROGRESS", boardOrder: null } });
    const { kind, slot } = await inspectionSlot(ctx.db, input.id);
    await logOnUnit(ctx.db, ctx.session.user.id, slot, kind === "CHECK_OUT" ? "Check-out inspection started" : "Inspection started");
  }),

  /** One item's answer — works or not, how many — saved as it is tapped. */
  setResult: protectedProcedure
    .input(
      z.object({
        inspectionId: z.string(),
        itemId: z.string().max(40),
        ok: z.boolean().nullable().optional(),
        count: z.number().int().min(0).max(999).nullable().optional(),
        note: z.string().max(1000).nullable().optional(),
        /** Not applicable here: counts as checked, with no defect. */
        notApplicable: z.boolean().optional(),
        // A speed test: megabits a second, and the screenshot of the result.
        downloadMbps: z.number().min(0).max(100_000).nullable().optional(),
        uploadMbps: z.number().min(0).max(100_000).nullable().optional(),
        screenshotUrl: z.string().max(2000).nullable().optional(),
        screenshotName: z.string().max(300).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { inspectionId, itemId, ...answer } = input;
      await ctx.db.inspectionResult.upsert({ where: { inspectionId_itemId: { inspectionId, itemId } }, create: { inspectionId, itemId, ...answer }, update: answer });
    }),

  addPhotos: protectedProcedure.input(z.object({ inspectionId: z.string(), photos: z.array(photoInput).min(1).max(100) })).mutation(async ({ ctx, input }) => {
    await ctx.db.inspectionPhoto.createMany({ data: input.photos.map((photo) => ({ inspectionId: input.inspectionId, url: photo.url, name: photo.name ?? null })) });
    const { slot } = await inspectionSlot(ctx.db, input.inspectionId);
    await logOnUnit(ctx.db, ctx.session.user.id, slot, `Inspection photos added (${input.photos.length})`);
  }),

  removePhoto: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const photo = await ctx.db.inspectionPhoto.delete({ where: { id: input.id } });
    const { slot } = await inspectionSlot(ctx.db, photo.inspectionId);
    await logOnUnit(ctx.db, ctx.session.user.id, slot, `Inspection photo removed${photo.name ? `: ${photo.name}` : ""}`);
  }),

  /** Finished on site: the inspector's task is done, and the apartment is ready unless a defect stops it. */
  finish: protectedProcedure.input(z.object({ id: z.string(), memo: z.string().max(5000).optional() })).mutation(async ({ ctx, input }) => {
    const row = await ctx.db.inspection.update({
      where: { id: input.id },
      data: { status: "DONE", finishedAt: new Date(), memo: input.memo?.trim() || null },
      include: { slot: { select: slotSelect } },
    });
    if (row.taskId) await taskCaller(ctx).update({ id: row.taskId, status: "DONE" });
    // Inspected at check-out: the guests have left.
    if (row.kind === "CHECK_OUT" && row.stayId) await ctx.db.roomingStay.updateMany({ where: { id: row.stayId, checkedOutAt: null }, data: { checkedOutAt: new Date() } });
    const defects = await ctx.db.defect.findMany({ where: { eventId: row.eventId, slotId: row.slotId }, select: { severity: true, status: true } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: row.slot.category.property.id, summary: `Inspection done: ${unitName(row.slot)}` });
    return { readiness: readinessOf(row, defects), kind: row.kind };
  }),

  /** Back to walking it — something was missed. */
  reopen: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    await ctx.db.inspection.update({ where: { id: input.id }, data: { status: "IN_PROGRESS", finishedAt: null } });
    const { slot } = await inspectionSlot(ctx.db, input.id);
    await logOnUnit(ctx.db, ctx.session.user.id, slot, "Inspection reopened");
  }),

  /** The rooming list for one arrival day confirmed with the hotel — by a call, or there — or undone. Its task is done. */
  confirmRoomingList: protectedProcedure
    .input(z.object({ eventId: z.string(), propertyId: z.string(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), how: z.enum(["CALL", "VISIT"]).nullable(), note: z.string().trim().max(1000).optional() }))
    .mutation(async ({ ctx, input }) => {
      const where = { eventId_propertyId_arrivalDay: { eventId: input.eventId, propertyId: input.propertyId, arrivalDay: parseDay(input.day) } };
      const data = input.how ? { how: input.how, note: input.note || null, confirmedAt: new Date(), confirmedById: ctx.session.user.id } : { how: null, confirmedAt: null, confirmedById: null };
      const check = await ctx.db.roomingListCheck.upsert({ where, create: { eventId: input.eventId, propertyId: input.propertyId, arrivalDay: parseDay(input.day), ...data }, update: data, include: { task: { select: { id: true, status: true } }, property: { select: { name: true } } } });
      if (check.task && (input.how ? check.task.status !== "DONE" : check.task.status === "DONE")) await taskCaller(ctx).update({ id: check.task.id, status: input.how ? "DONE" : "TODO" });
      await logAudit(ctx.db, {
        actorId: ctx.session.user.id,
        entity: "Property",
        entityId: input.propertyId,
        summary: input.how ? `Rooming list confirmed with the hotel for ${formatDate(parseDay(input.day))} — ${input.how === "CALL" ? "by phone" : "on site"}` : `Rooming list confirmation for ${formatDate(parseDay(input.day))} undone`,
      });
    }),

  /** Make the confirmation tasks for a property's arrival days that have none yet — new arrivals since. */
  confirmationTasks: protectedProcedure.input(z.object({ eventId: z.string(), propertyId: z.string() })).mutation(async ({ ctx, input }) => {
    await confirmationTasks(ctx, input.eventId, input.propertyId);
  }),

  // --- Check-out (doc §6.12, the owner 2026-11-30) ---------------------------------------------

  /** The stays leaving on a day, by property and room: guests, key, checked out, the check-out inspection and its differences. */
  departures: protectedProcedure.input(z.object({ eventId: z.string(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })).query(async ({ ctx, input }) => {
    const stays = await ctx.db.roomingStay.findMany({
      where: { removedAt: null, salesRequest: { eventId: input.eventId }, checkOut: parseDay(input.day) },
      include: {
        slot: { select: slotSelect },
        salesRequest: { select: { client: { select: { name: true, shortName: true } } } },
        inspections: { where: { kind: "CHECK_OUT" }, orderBy: { createdAt: "desc" }, take: 1, select: { id: true, status: true, baselineId: true, checklist: true, eventId: true, slotId: true, inspector: person } },
      },
    });
    const rows = [];
    for (const stay of stays) {
      const inspection = stay.inspections[0] ?? null;
      const found = inspection?.status === "DONE" ? (await findingsFor(ctx.db, inspection)).findings.length : null;
      rows.push({
        id: stay.id,
        propertyId: stay.slot.category.property.id,
        property: stay.slot.category.property.name,
        unit: unitName(stay.slot).split(" · ").slice(1).join(" · "),
        slotNumber: stay.slot.slotNumber,
        unitNumber: stay.slot.unitNumber,
        roomType: stay.slot.category.name,
        client: stay.salesRequest.client.shortName ?? stay.salesRequest.client.name,
        checkIn: stay.checkIn,
        guests: ((stay.guests as { firstName?: string; lastName?: string }[] | null) ?? []).map((guest) => `${guest.firstName ?? ""} ${guest.lastName ?? ""}`.trim()).filter(Boolean),
        keyHandedOver: stay.keyHandedOver,
        keyReturned: stay.keyReturned,
        checkedOutAt: stay.checkedOutAt,
        inspection: inspection && { id: inspection.id, status: inspection.status, inspector: inspection.inspector },
        differences: found,
      });
    }
    return rows.sort((a, b) => a.property.localeCompare(b.property) || compareUnits(a, b));
  }),

  /**
   * The check-out inspection of a stay — made the first time, with the checklist the room was last
   * inspected with, compared with that inspection; the inspector gets a task. Started at once, or planned.
   */
  checkout: protectedProcedure.input(z.object({ stayId: z.string(), start: z.boolean().default(true), inspectorId: z.string().nullish() })).mutation(async ({ ctx, input }) => {
    const stay = await ctx.db.roomingStay.findUniqueOrThrow({ where: { id: input.stayId }, include: { slot: { select: slotSelect }, salesRequest: { select: { eventId: true } } } });
    const eventId = stay.salesRequest.eventId;
    if (!eventId) throw new TRPCError({ code: "BAD_REQUEST", message: "This stay is not on an event." });
    const inspectorId = input.inspectorId === undefined ? ctx.session.user.id : input.inspectorId;
    let inspection = await ctx.db.inspection.findFirst({ where: { stayId: stay.id, kind: "CHECK_OUT" }, orderBy: { createdAt: "desc" } });
    if (!inspection) {
      const baseline = await baselineFor(ctx.db, eventId, stay.slotId, stay.id);
      const checklist = baseline ? readChecklist(baseline.checklist) : await ctx.db.$transaction((tx) => checklistFor(tx, stay.slot.category.id));
      inspection = await ctx.db.inspection.create({
        data: { eventId, slotId: stay.slotId, kind: "CHECK_OUT", stayId: stay.id, baselineId: baseline?.id ?? null, scheduledOn: stay.checkOut, inspectorId, checklist, createdById: ctx.session.user.id },
      });
      const type = await taskType(ctx.db, "Inspection");
      const task = await taskCaller(ctx).create({
        title: `Check-out: ${unitName(stay.slot)}`,
        details: `The guests leave ${formatDate(stay.checkOut)}. Walk the room with its checklist: what does not work any more, what is missing, any new damage — with photos. It is compared with the room as they found it.\n\nOpen the inspection: /inspections/${inspection.id}`,
        deadline: dayKey(stay.checkOut),
        typeId: type.id,
        assigneeIds: inspectorId ? [inspectorId] : [],
        eventId,
        propertyId: stay.slot.category.property.id,
      });
      inspection = await ctx.db.inspection.update({ where: { id: inspection.id }, data: { taskId: task.id } });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: stay.slot.category.property.id, summary: `Check-out inspection ${input.start ? "started" : "planned"}: ${unitName(stay.slot)}` });
    }
    if (input.start && inspection.status === "PLANNED") {
      await ctx.db.inspection.update({ where: { id: inspection.id }, data: { status: "IN_PROGRESS", startedAt: new Date(), inspectorId: inspection.inspectorId ?? ctx.session.user.id } });
      if (inspection.taskId) await ctx.db.task.update({ where: { id: inspection.taskId }, data: { status: "IN_PROGRESS", boardOrder: null } });
    }
    return { id: inspection.id };
  }),

  /** The guests left — and whether the key came back. */
  setCheckedOut: protectedProcedure.input(z.object({ stayId: z.string(), on: z.boolean() })).mutation(async ({ ctx, input }) => {
    const stay = await ctx.db.roomingStay.update({ where: { id: input.stayId }, data: { checkedOutAt: input.on ? new Date() : null }, include: { slot: { select: slotSelect } } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: stay.slot.category.property.id, summary: `${input.on ? "Checked out" : "Check-out undone"}: ${unitName(stay.slot)}` });
  }),
  setKeyReturned: protectedProcedure.input(z.object({ stayId: z.string(), on: z.boolean() })).mutation(async ({ ctx, input }) => {
    const stay = await ctx.db.roomingStay.update({ where: { id: input.stayId }, data: { keyReturned: input.on }, select: { slot: { select: slotSelect } } });
    await logOnUnit(ctx.db, ctx.session.user.id, stay.slot, input.on ? "Key returned at check-out" : "Key return undone");
  }),

  /**
   * The check-out report: the stay, the room as the guests found it and as they left it, every
   * difference with its photos and the office's call on it, and what the guests told us themselves.
   */
  checkoutReport: protectedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const inspection = await ctx.db.inspection.findUniqueOrThrow({
      where: { id: input.id },
      include: {
        event: { select: { id: true, name: true } },
        slot: { select: slotSelect },
        inspector: person,
        baseline: { select: { id: true, finishedAt: true, inspector: person } },
        decisions: { include: { decidedBy: person } },
        stay: { select: { id: true, checkIn: true, checkOut: true, guests: true, checkedOutAt: true, keyHandedOver: true, keyReturned: true, salesRequest: { select: { id: true, client: { select: { name: true } } } } } },
      },
    });
    const { findings, defects } = await findingsFor(ctx.db, inspection);
    const reported = inspection.stayId ? await ctx.db.defect.findMany({ where: { stayId: inspection.stayId }, orderBy: { createdAt: "asc" } }) : [];
    const photos = (value: unknown) => (value as { url: string; name?: string | null }[] | null) ?? [];
    return {
      id: inspection.id,
      status: inspection.status,
      finishedAt: inspection.finishedAt,
      memo: inspection.memo,
      inspector: inspection.inspector,
      event: inspection.event,
      propertyId: inspection.slot.category.property.id,
      unit: unitName(inspection.slot),
      roomType: inspection.slot.category.name,
      baseline: inspection.baseline,
      stay: inspection.stay && {
        id: inspection.stay.id,
        checkIn: inspection.stay.checkIn,
        checkOut: inspection.stay.checkOut,
        checkedOutAt: inspection.stay.checkedOutAt,
        keyHandedOver: inspection.stay.keyHandedOver,
        keyReturned: inspection.stay.keyReturned,
        client: inspection.stay.salesRequest.client.name,
        salesRequestId: inspection.stay.salesRequest.id,
        guests: ((inspection.stay.guests as { firstName?: string; lastName?: string }[] | null) ?? []).map((guest) => `${guest.firstName ?? ""} ${guest.lastName ?? ""}`.trim()).filter(Boolean),
      },
      findings: findings.map((finding) => ({
        ...finding,
        defects: defects.filter((defect) => finding.defectIds.includes(defect.id)).map((defect) => ({ id: defect.id, headline: defect.headline, photos: photos(defect.photos) })),
        decision: inspection.decisions.find((one) => one.key === finding.key) ?? null,
      })),
      reported: reported.map((defect) => ({ id: defect.id, source: defect.source, description: defect.description, area: defect.area, status: defect.status, createdAt: defect.createdAt, photos: photos(defect.photos) })),
    };
  }),

  /** The office's call on one difference: the guests' doing (to charge), wear and tear, or there before. */
  decideCheckout: protectedProcedure
    .input(z.object({ inspectionId: z.string(), key: z.string().max(60), call: z.enum(["CHARGE", "WEAR", "BEFORE"]).nullable(), note: z.string().trim().max(1000).optional() }))
    .mutation(async ({ ctx, input }) => {
      const { slot } = await inspectionSlot(ctx.db, input.inspectionId);
      if (!input.call) {
        await ctx.db.checkoutDecision.deleteMany({ where: { inspectionId: input.inspectionId, key: input.key } });
        await logOnUnit(ctx.db, ctx.session.user.id, slot, "Check-out decision taken back");
        return;
      }
      const CALLS = { CHARGE: "charge the client", WEAR: "normal wear", BEFORE: "was there before" } as const;
      await logOnUnit(ctx.db, ctx.session.user.id, slot, `Check-out difference decided: ${CALLS[input.call]}`, input.note ? `Note: ${input.note}` : null);
      await ctx.db.checkoutDecision.upsert({
        where: { inspectionId_key: { inspectionId: input.inspectionId, key: input.key } },
        create: { inspectionId: input.inspectionId, key: input.key, call: input.call, note: input.note || null, decidedById: ctx.session.user.id },
        update: { call: input.call, ...(input.note !== undefined && { note: input.note || null }), decidedById: ctx.session.user.id, decidedAt: new Date() },
      });
    }),

  // --- Defects ---------------------------------------------------------------------------

  addDefect: protectedProcedure
    .input(
      z.object({
        inspectionId: z.string(),
        itemId: z.string().max(40).nullish(),
        area: z.string().max(100).nullish(),
        description: z.string().trim().min(1, "Say what is wrong.").max(2000),
        severity,
        photos: z.array(photoInput).max(30).default([]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const inspection = await ctx.db.inspection.findUniqueOrThrow({ where: { id: input.inspectionId }, select: { eventId: true, slotId: true, checklist: true } });
      // Said in full: the item it was found on goes first where the words do not name it.
      const item = input.itemId ? readChecklist(inspection.checklist).flatMap((section) => section.items).find((one) => one.id === input.itemId) : undefined;
      input = { ...input, description: defectHeadline(input.description, item?.label) };
      // One defect per checklist item while it is open: a second tap changes it rather than adding another.
      const existing = input.itemId
        ? await ctx.db.defect.findFirst({ where: { inspectionId: input.inspectionId, itemId: input.itemId, status: { not: "CHECKED" } }, select: { id: true } })
        : null;
      const data = { area: input.area ?? null, description: input.description, severity: input.severity, photos: input.photos };
      const defect = existing
        ? await ctx.db.defect.update({ where: { id: existing.id }, data })
        : await ctx.db.defect.create({ data: { ...data, eventId: inspection.eventId, slotId: inspection.slotId, inspectionId: input.inspectionId, itemId: input.itemId ?? null, createdById: ctx.session.user.id } });
      const { slot } = await inspectionSlot(ctx.db, input.inspectionId);
      await logOnUnit(ctx.db, ctx.session.user.id, slot, `${existing ? "Defect changed" : "Defect found"}: ${input.description} (${SEVERITY_WORDS[input.severity]})`, input.photos.length ? `Photos: ${input.photos.length}` : null);
      return { id: defect.id };
    }),

  /** Change a defect: its words, how serious (the office deciding a "Not sure"), its photos. */
  updateDefect: protectedProcedure
    .input(z.object({ id: z.string(), description: z.string().trim().min(1).max(2000).optional(), severity: severity.optional(), photos: z.array(photoInput).max(30).optional() }))
    .mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      const before = await defectSlot(ctx.db, id);
      await ctx.db.defect.update({ where: { id }, data });
      const changes = [
        data.description !== undefined && data.description !== before.description ? `Description: ${before.description} → ${data.description}` : null,
        data.severity !== undefined && data.severity !== before.severity ? `How serious: ${SEVERITY_WORDS[before.severity]} → ${SEVERITY_WORDS[data.severity]}` : null,
        data.photos !== undefined ? `Photos: ${data.photos.length}` : null,
      ].filter(Boolean);
      if (changes.length) await logOnUnit(ctx.db, ctx.session.user.id, before.slot, `Defect changed: ${data.description ?? before.description}`, changes.join("\n"));
    }),

  /** Taken back — added by mistake. Not once a task is fixing it. */
  removeDefect: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const defect = await ctx.db.defect.findUniqueOrThrow({ where: { id: input.id }, select: { taskId: true } });
    if (defect.taskId) throw new TRPCError({ code: "BAD_REQUEST", message: "A task is fixing this defect — check it instead." });
    const gone = await defectSlot(ctx.db, input.id);
    await ctx.db.defect.delete({ where: { id: input.id } });
    await logOnUnit(ctx.db, ctx.session.user.id, gone.slot, `Defect removed: ${gone.description}`);
  }),

  /** From the defect inbox: a cleaning, maintenance or other task that fixes it. Done, the defect is fixed — to be checked. */
  defectTask: protectedProcedure
    .input(z.object({ defectId: z.string(), kind: z.enum(["Cleaning", "Maintenance", "Other"]), assigneeIds: z.array(z.string()).max(10), deadline: optionalDay }))
    .mutation(async ({ ctx, input }) => {
      const found = await ctx.db.defect.findUniqueOrThrow({ where: { id: input.defectId }, include: { slot: { select: slotSelect } } });
      const [defect] = (await withHeadlines(ctx.db, [found])).map((one) => ({ ...one, description: one.headline }));
      if (!defect) throw new TRPCError({ code: "NOT_FOUND" });
      if (defect.taskId) throw new TRPCError({ code: "BAD_REQUEST", message: "This defect already has a task." });
      const type = input.kind === "Other" ? null : await taskType(ctx.db, input.kind);
      const task = await taskCaller(ctx).create({
        title: `${input.kind === "Other" ? "Fix" : input.kind}: ${defect.description} — ${unitName(defect.slot)}`.slice(0, 300),
        details: `${defect.area ? `${defect.area}: ` : ""}${defect.description}\n\nOnce it is fixed, mark this task Done — the defect then waits to be checked on the apartment's inspection.${defect.inspectionId ? `\n\nThe inspection: /inspections/${defect.inspectionId}` : ""}`,
        deadline: input.deadline ?? "",
        typeId: type?.id ?? null,
        assigneeIds: input.assigneeIds,
        eventId: defect.eventId,
        propertyId: defect.slot.category.property.id,
        priority: defect.severity === "BEFORE_CHECK_IN" ? "HIGH" : null,
      });
      await ctx.db.defect.update({ where: { id: defect.id }, data: { taskId: task.id } });
      await logOnUnit(ctx.db, ctx.session.user.id, defect.slot, `${input.kind} task made to fix: ${defect.description}`);
      return { taskId: task.id };
    }),

  /** Fixed without a task — the person on site sorted it. */
  /**
   * Fixed, from the defect inbox (the owner 2026-11-29: "we should be able to mark as fixed from
   * here"): fixed and checked in one — by whoever says so in the office. Its task, if any, is done;
   * the room's inspection sheet shows the item as it now is; the room may now be ready.
   */
  fixedAndChecked: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const now = new Date();
    const before = await ctx.db.defect.findUniqueOrThrow({ where: { id: input.id }, select: { fixedAt: true, taskId: true, task: { select: { status: true } } } });
    const defect = await ctx.db.defect.update({
      where: { id: input.id },
      data: { status: "CHECKED", fixedAt: before.fixedAt ?? now, checkedAt: now, checkedById: ctx.session.user.id },
      select: { eventId: true, slotId: true, inspectionId: true, itemId: true, description: true, slot: { select: slotSelect } },
    });
    if (before.taskId && before.task?.status !== "DONE") await taskCaller(ctx).update({ id: before.taskId, status: "DONE" });
    await sheetShowsFixed(ctx.db, defect);
    await followDefect(ctx.db, input.id, ctx.session.user.id);
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: defect.slot.category.property.id, summary: `Defect fixed and checked: ${defect.description} — ${unitName(defect.slot)}` });
    const latest = await ctx.db.inspection.findFirst({ where: { eventId: defect.eventId, slotId: defect.slotId }, orderBy: { createdAt: "desc" }, select: { status: true } });
    const defects = await ctx.db.defect.findMany({ where: { eventId: defect.eventId, slotId: defect.slotId }, select: { severity: true, status: true } });
    return { readiness: readinessOf(latest, defects) };
  }),

  markFixed: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    await ctx.db.defect.update({ where: { id: input.id }, data: { status: "FIXED", fixedAt: new Date() } });
    await followDefect(ctx.db, input.id, ctx.session.user.id);
    const fixed = await defectSlot(ctx.db, input.id);
    await logOnUnit(ctx.db, ctx.session.user.id, fixed.slot, `Defect fixed, to be checked: ${fixed.description}`);
  }),

  /**
   * Checked on the apartment: fixed (it no longer stops the check-in) or not
   * (to fix again — a new task can be made; the old one stays done).
   */
  check: protectedProcedure.input(z.object({ id: z.string(), fixed: z.boolean() })).mutation(async ({ ctx, input }) => {
    const defect = await ctx.db.defect.update({
      where: { id: input.id },
      data: input.fixed ? { status: "CHECKED", checkedAt: new Date(), checkedById: ctx.session.user.id } : { status: "OPEN", fixedAt: null, taskId: null },
      select: { eventId: true, slotId: true, inspectionId: true, itemId: true },
    });
    if (input.fixed) await sheetShowsFixed(ctx.db, defect);
    await followDefect(ctx.db, input.id, ctx.session.user.id);
    const checked = await defectSlot(ctx.db, input.id);
    await logOnUnit(ctx.db, ctx.session.user.id, checked.slot, input.fixed ? `Defect checked — fixed: ${checked.description}` : `Defect checked — not fixed, to fix again: ${checked.description}`);
    const latest = await ctx.db.inspection.findFirst({ where: { eventId: defect.eventId, slotId: defect.slotId }, orderBy: { createdAt: "desc" }, select: { status: true } });
    const defects = await ctx.db.defect.findMany({ where: { eventId: defect.eventId, slotId: defect.slotId }, select: { severity: true, status: true } });
    return { readiness: readinessOf(latest, defects) };
  }),
});
