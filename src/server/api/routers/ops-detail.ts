import { OpsDetailKind, OpsDetailSource, type Prisma } from "generated/prisma";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { parseDay } from "~/lib/dates";
import { groupOf } from "~/lib/stages";
import { checklistIdFor, goesOnChecklist, OPS_CHECKLIST_AREA, opsDetailSummary, opsDetailWords, opsKindOrder } from "~/lib/ops-details";
import { addToChecklist } from "~/server/api/routers/inspection";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { logAudit } from "~/server/audit";

/**
 * Ops details (doc §6.15, the team 2026-12-15): what is included at a property for an event — in
 * the rate, in each unit, shared, or an extra at a cost — and where it was agreed. Filled in by ops
 * on the property, for the event; the contract is never touched (the owner, 2026-12-15: "definitely
 * don't change the contract"). Each change goes in the property's history; unit items go on the
 * inspection checklist from here (§6.10).
 */

const blank = (value: string | null | undefined) => (value?.trim() ? value.trim() : null);

export const opsDetailInput = z.object({
  kind: z.nativeEnum(OpsDetailKind),
  item: z.string().trim().min(1, "Say what it is — cleaning, a fridge.").max(200),
  details: z.string().max(1000).nullish(),
  quantity: z.number().int().min(0).max(9999).nullish(),
  costCents: z.number().int().min(0).nullish(),
  currency: z.string().length(3).nullish(),
  costPer: z.string().max(100).nullish(),
  categoryId: z.string().nullish(),
  source: z.nativeEnum(OpsDetailSource).default("MEETING"),
  agreedOn: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "That date does not look right").nullish(),
  sourceUrl: z.string().max(2000).nullish(),
  toDecide: z.boolean().default(false),
});
export type OpsDetailInput = z.infer<typeof opsDetailInput>;

const lineInclude = {
  category: { select: { id: true, name: true } },
  addedBy: { select: { id: true, name: true, email: true } },
} satisfies Prisma.OpsDetailInclude;

const byKind = <T extends { kind: OpsDetailKind; position: number; createdAt: Date }>(lines: T[]) =>
  [...lines].sort((a, b) => opsKindOrder.indexOf(a.kind) - opsKindOrder.indexOf(b.kind) || a.position - b.position || a.createdAt.getTime() - b.createdAt.getTime());

/** The line as saved: the room type must be the property's; a cost only with a currency. */
async function checked(db: Prisma.TransactionClient, propertyId: string, line: OpsDetailInput) {
  const categoryId = line.categoryId ?? null;
  if (categoryId) {
    const category = await db.roomCategory.findUnique({ where: { id: categoryId }, select: { propertyId: true } });
    if (category?.propertyId !== propertyId) throw new TRPCError({ code: "BAD_REQUEST", message: "That room type is not at this property." });
  }
  const costCents = line.costCents ?? null;
  return {
    kind: line.kind,
    item: line.item.trim(),
    details: blank(line.details),
    quantity: line.quantity ?? null,
    costCents,
    currency: costCents !== null ? (line.currency ?? "USD") : null,
    costPer: costCents !== null ? blank(line.costPer) : null,
    categoryId,
    source: line.source,
    agreedOn: line.agreedOn ? parseDay(line.agreedOn) : null,
    sourceUrl: blank(line.sourceUrl),
    toDecide: line.toDecide,
  };
}

const eventName = async (db: Prisma.TransactionClient, eventId: string) => (await db.event.findUniqueOrThrow({ where: { id: eventId }, select: { name: true } })).name;

/** Add a line for a property at an event — used by the page and by Claude. */
export async function addOpsDetail(db: Prisma.TransactionClient, actorId: string, eventId: string, propertyId: string, line: OpsDetailInput) {
  await db.property.findUniqueOrThrow({ where: { id: propertyId }, select: { id: true } });
  const data = await checked(db, propertyId, line);
  const last = await db.opsDetail.aggregate({ where: { eventId, propertyId }, _max: { position: true } });
  const saved = await db.opsDetail.create({ data: { ...data, eventId, propertyId, addedById: actorId, position: (last._max.position ?? 0) + 1 }, include: lineInclude });
  await logAudit(db, { actorId, entity: "Property", entityId: propertyId, summary: `Ops details (${await eventName(db, eventId)}): added ${opsDetailWords(saved)}`, changes: opsDetailSummary(saved) });
  return saved;
}

/** Change a line — used by the page and by Claude. */
export async function updateOpsDetail(db: Prisma.TransactionClient, actorId: string, id: string, line: OpsDetailInput) {
  const before = await db.opsDetail.findUniqueOrThrow({ where: { id } });
  const data = await checked(db, before.propertyId, line);
  const saved = await db.opsDetail.update({ where: { id }, data, include: lineInclude });
  const was = opsDetailSummary(before);
  const now = opsDetailSummary(saved);
  if (was !== now)
    await logAudit(db, { actorId, entity: "Property", entityId: before.propertyId, summary: `Ops details (${await eventName(db, before.eventId)}): changed ${opsDetailWords(saved)}`, changes: `${was} → ${now}` });
  return saved;
}

export const opsDetailRouter = createTRPCRouter({
  /** A property's lines at one event, kind by kind, with its room types to narrow a line to. */
  forEntry: protectedProcedure.input(z.object({ eventId: z.string(), propertyId: z.string() })).query(async ({ ctx, input }) => {
    const [lines, categories] = await Promise.all([
      ctx.db.opsDetail.findMany({ where: { eventId: input.eventId, propertyId: input.propertyId }, include: lineInclude }),
      ctx.db.roomCategory.findMany({ where: { propertyId: input.propertyId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    ]);
    return { lines: byKind(lines), categories };
  }),

  /** On a property's page: its lines, event by event. */
  forProperty: protectedProcedure.input(z.object({ propertyId: z.string() })).query(async ({ ctx, input }) => {
    const lines = await ctx.db.opsDetail.findMany({ where: { propertyId: input.propertyId }, include: { ...lineInclude, event: { select: { id: true, name: true, startDate: true } } } });
    const events = [...new Map(lines.map((line) => [line.eventId, line.event])).values()].sort((a, b) => b.startDate.getTime() - a.startDate.getTime());
    return events.map((event) => ({ event, lines: byKind(lines.filter((line) => line.eventId === event.id)) }));
  }),

  /**
   * On the event's Operations: every property's lines, property by property, and how many are
   * still to decide. The event's contracted properties with nothing recorded yet are listed too.
   */
  forEvent: protectedProcedure.input(z.object({ eventId: z.string() })).query(async ({ ctx, input }) => {
    const [lines, entries, contracts] = await Promise.all([
      ctx.db.opsDetail.findMany({ where: { eventId: input.eventId }, include: { ...lineInclude, property: { select: { id: true, name: true } } } }),
      ctx.db.scoutingEntry.findMany({
        where: { eventId: input.eventId },
        select: { status: true, categoryContracts: { select: { status: true } }, property: { select: { id: true, name: true } } },
      }),
      ctx.db.contract.findMany({ where: { eventId: input.eventId, party: "SUPPLIER" }, select: { propertyId: true, alsoCovers: { select: { id: true } } } }),
    ]);
    // Contracted as the Properties tab shows it: by hand, a supplier contract, or a contracted room type.
    const withContract = new Set(contracts.flatMap((contract) => [contract.propertyId, ...contract.alsoCovers.map((property) => property.id)]));
    const contractedEntries = entries.filter((entry) => groupOf({ ...entry, hasSupplierContract: withContract.has(entry.property.id) }) === "CONTRACTED");
    const properties = new Map<string, { id: string; name: string }>();
    for (const entry of contractedEntries) properties.set(entry.property.id, entry.property);
    for (const line of lines) properties.set(line.property.id, line.property);
    return [...properties.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((property) => {
        const own = byKind(lines.filter((line) => line.propertyId === property.id));
        return { property, lines: own, toDecide: own.filter((line) => line.toDecide).length };
      });
  }),

  add: protectedProcedure.input(z.object({ eventId: z.string(), propertyId: z.string(), line: opsDetailInput })).mutation(({ ctx, input }) =>
    ctx.db.$transaction((tx) => addOpsDetail(tx, ctx.session.user.id, input.eventId, input.propertyId, input.line)),
  ),

  update: protectedProcedure.input(z.object({ id: z.string(), line: opsDetailInput })).mutation(({ ctx, input }) =>
    ctx.db.$transaction((tx) => updateOpsDetail(tx, ctx.session.user.id, input.id, input.line)),
  ),

  remove: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const line = await ctx.db.opsDetail.findUniqueOrThrow({ where: { id: input.id }, include: { event: { select: { name: true } } } });
    await ctx.db.$transaction(async (tx) => {
      await tx.opsDetail.delete({ where: { id: line.id } });
      await logAudit(tx, { actorId: ctx.session.user.id, entity: "Property", entityId: line.propertyId, summary: `Ops details (${line.event.name}): removed ${opsDetailWords(line)}`, changes: opsDetailSummary(line) });
    });
  }),

  /**
   * Put a line on the inspection checklist (doc §6.10): an item in each unit, or a shared one, with
   * how many — on its room type's checklist, else the property's — in the area "Agreed for the
   * units", and on inspections planned but not started.
   */
  addToChecklist: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const line = await ctx.db.opsDetail.findUniqueOrThrow({ where: { id: input.id } });
    if (!goesOnChecklist(line.kind)) throw new TRPCError({ code: "BAD_REQUEST", message: "Only something in the units goes on the inspection checklist." });
    const label = line.kind === "SHARED" ? `${line.item} (shared)` : line.item;
    await ctx.db.$transaction(async (tx) => {
      await addToChecklist(tx, { propertyId: line.propertyId, categoryId: line.categoryId }, "inventory", OPS_CHECKLIST_AREA, { id: checklistIdFor(line.id), label, expected: line.quantity });
      await logAudit(tx, { actorId: ctx.session.user.id, entity: "Property", entityId: line.propertyId, summary: `Added to the inspection checklist from the ops details: ${label}${line.quantity !== null ? ` (${line.quantity})` : ""}` });
      await tx.opsDetail.update({ where: { id: line.id }, data: { onChecklist: true } });
    });
  }),
});
