import { InclusionKind, InclusionSource, type Prisma } from "generated/prisma";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { parseDay } from "~/lib/dates";
import { coveredIds } from "~/lib/finance";
import { checklistIdFor, CONTRACT_CHECKLIST_AREA, goesOnChecklist, inclusionKindOrder, inclusionSummary, inclusionWords } from "~/lib/inclusions";
import { addToChecklist } from "~/server/api/routers/inspection";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { logAudit } from "~/server/audit";

/**
 * What a supplier contract includes (doc §7.1, the team 2026-12-15): one line per item — in the
 * rate, in each unit, shared, or an extra at a cost — as signed and as agreed later, each change
 * in the contract's history; shown on the contract, on each property it covers, and put on the
 * inspection checklist from there (§6.10).
 */

const blank = (value: string | null | undefined) => (value?.trim() ? value.trim() : null);

export const inclusionInput = z.object({
  kind: z.nativeEnum(InclusionKind),
  item: z.string().trim().min(1, "Say what it is — cleaning, a fridge.").max(200),
  details: z.string().max(1000).nullish(),
  quantity: z.number().int().min(0).max(9999).nullish(),
  costCents: z.number().int().min(0).nullish(),
  currency: z.string().length(3).nullish(),
  costPer: z.string().max(100).nullish(),
  propertyId: z.string().nullish(),
  categoryId: z.string().nullish(),
  source: z.nativeEnum(InclusionSource).default("CONTRACT"),
  agreedOn: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "That date does not look right").nullish(),
  sourceUrl: z.string().max(2000).nullish(),
  toDecide: z.boolean().default(false),
});
export type InclusionInput = z.infer<typeof inclusionInput>;

const lineInclude = {
  property: { select: { id: true, name: true } },
  category: { select: { id: true, name: true } },
  addedBy: { select: { id: true, name: true, email: true } },
} satisfies Prisma.ContractInclusionInclude;

const byKind = <T extends { kind: InclusionKind; position: number; createdAt: Date }>(lines: T[]) =>
  [...lines].sort((a, b) => inclusionKindOrder.indexOf(a.kind) - inclusionKindOrder.indexOf(b.kind) || a.position - b.position || a.createdAt.getTime() - b.createdAt.getTime());

/** The properties a contract covers, and their room types — what a line may be narrowed to. */
async function scopeOf(db: Prisma.TransactionClient, contractId: string) {
  const contract = await db.contract.findUniqueOrThrow({ where: { id: contractId }, select: { id: true, party: true, propertyId: true, currency: true, alsoCovers: { select: { id: true } } } });
  const ids = coveredIds(contract);
  const properties = ids.length
    ? await db.property.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, categories: { select: { id: true, name: true }, orderBy: { name: "asc" } } }, orderBy: { name: "asc" } })
    : [];
  return { contract, properties };
}

/** Checks the line's property and room type are among what the contract covers. */
async function checked(db: Prisma.TransactionClient, contractId: string, line: InclusionInput) {
  const { contract, properties } = await scopeOf(db, contractId);
  if (contract.party !== "SUPPLIER") throw new TRPCError({ code: "BAD_REQUEST", message: "What is included is kept on a contract with a hotel, landlord or contractor." });
  let propertyId = line.propertyId ?? null;
  const categoryId = line.categoryId ?? null;
  if (categoryId) {
    const owner = properties.find((property) => property.categories.some((category) => category.id === categoryId));
    if (!owner) throw new TRPCError({ code: "BAD_REQUEST", message: "That room type is not at a property this contract covers." });
    propertyId = owner.id;
  }
  if (propertyId && !properties.some((property) => property.id === propertyId)) throw new TRPCError({ code: "BAD_REQUEST", message: "That property is not covered by this contract." });
  const costCents = line.kind === "EXTRA" || line.costCents != null ? (line.costCents ?? null) : null;
  return {
    kind: line.kind,
    item: line.item.trim(),
    details: blank(line.details),
    quantity: line.quantity ?? null,
    costCents,
    currency: costCents !== null ? (line.currency ?? contract.currency ?? "USD") : null,
    costPer: costCents !== null ? blank(line.costPer) : null,
    propertyId,
    categoryId,
    source: line.source,
    agreedOn: line.agreedOn ? parseDay(line.agreedOn) : null,
    sourceUrl: blank(line.sourceUrl),
    toDecide: line.toDecide,
  };
}

/** Lines of a contract that a property sees: those for all it covers, and its own. */
const forPropertyWhere = (propertyId: string): Prisma.ContractInclusionWhereInput => ({
  OR: [{ propertyId: null }, { propertyId }],
  contract: { party: "SUPPLIER", OR: [{ propertyId }, { alsoCovers: { some: { id: propertyId } } }] },
});

/** Add a line to a contract — used by the page and by Claude. */
export async function addInclusion(db: Prisma.TransactionClient, actorId: string, contractId: string, line: InclusionInput) {
  const data = await checked(db, contractId, line);
  const last = await db.contractInclusion.aggregate({ where: { contractId }, _max: { position: true } });
  const saved = await db.contractInclusion.create({ data: { ...data, contractId, addedById: actorId, position: (last._max.position ?? 0) + 1 }, include: lineInclude });
  await logAudit(db, { actorId, entity: "Contract", entityId: contractId, summary: `What's included: added ${inclusionWords(saved)}`, changes: inclusionSummary(saved) });
  return saved;
}

/** Change a line — used by the page and by Claude. */
export async function updateInclusion(db: Prisma.TransactionClient, actorId: string, id: string, line: InclusionInput) {
  const before = await db.contractInclusion.findUniqueOrThrow({ where: { id } });
  const data = await checked(db, before.contractId, line);
  const saved = await db.contractInclusion.update({ where: { id }, data, include: lineInclude });
  const was = inclusionSummary(before);
  const now = inclusionSummary(saved);
  if (was !== now) await logAudit(db, { actorId, entity: "Contract", entityId: before.contractId, summary: `What's included: changed ${inclusionWords(saved)}`, changes: `${was} → ${now}` });
  return saved;
}

export const inclusionRouter = createTRPCRouter({
  /** A contract's lines, kind by kind, and what each may be narrowed to. */
  forContract: protectedProcedure.input(z.object({ contractId: z.string() })).query(async ({ ctx, input }) => {
    const [lines, scope] = await Promise.all([
      ctx.db.contractInclusion.findMany({ where: { contractId: input.contractId }, include: lineInclude }),
      ctx.db.$transaction((tx) => scopeOf(tx, input.contractId)),
    ]);
    return { lines: byKind(lines), properties: scope.properties, currency: scope.contract.currency };
  }),

  /**
   * What a property's supplier contracts include (doc §7.1): every contract that covers it —
   * its own or shared — with the lines for all it covers and those for this property.
   */
  forProperty: protectedProcedure.input(z.object({ propertyId: z.string(), eventId: z.string().optional() })).query(async ({ ctx, input }) => {
    const contracts = await ctx.db.contract.findMany({
      where: { party: "SUPPLIER", ...(input.eventId && { eventId: input.eventId }), OR: [{ propertyId: input.propertyId }, { alsoCovers: { some: { id: input.propertyId } } }] },
      select: { id: true, name: true, eventId: true, event: { select: { name: true } }, property: { select: { id: true, name: true } } },
      orderBy: { createdAt: "asc" },
    });
    const lines = contracts.length
      ? await ctx.db.contractInclusion.findMany({ where: { ...forPropertyWhere(input.propertyId), contractId: { in: contracts.map((contract) => contract.id) } }, include: lineInclude })
      : [];
    return contracts.map((contract) => ({ ...contract, lines: byKind(lines.filter((line) => line.contractId === contract.id)) }));
  }),

  add: protectedProcedure.input(z.object({ contractId: z.string(), line: inclusionInput })).mutation(({ ctx, input }) =>
    ctx.db.$transaction((tx) => addInclusion(tx, ctx.session.user.id, input.contractId, input.line)),
  ),

  update: protectedProcedure.input(z.object({ id: z.string(), line: inclusionInput })).mutation(({ ctx, input }) =>
    ctx.db.$transaction((tx) => updateInclusion(tx, ctx.session.user.id, input.id, input.line)),
  ),

  remove: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const line = await ctx.db.contractInclusion.findUniqueOrThrow({ where: { id: input.id } });
    await ctx.db.$transaction(async (tx) => {
      await tx.contractInclusion.delete({ where: { id: line.id } });
      await logAudit(tx, { actorId: ctx.session.user.id, entity: "Contract", entityId: line.contractId, summary: `What's included: removed ${inclusionWords(line)}`, changes: inclusionSummary(line) });
    });
  }),

  /**
   * Put a line on the inspection checklist (doc §6.10): an item in each unit, or a shared one, with
   * how many — on its room type's checklist, else its property's, else each property the contract
   * covers — in the area "From the contract", and on inspections planned but not started.
   */
  addToChecklist: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const line = await ctx.db.contractInclusion.findUniqueOrThrow({ where: { id: input.id }, include: { contract: { select: { propertyId: true, alsoCovers: { select: { id: true } } } }, property: { select: { name: true } } } });
    if (!goesOnChecklist(line.kind)) throw new TRPCError({ code: "BAD_REQUEST", message: "Only something in the units goes on the inspection checklist." });
    const targets = line.propertyId ? [line.propertyId] : coveredIds(line.contract);
    if (!targets.length) throw new TRPCError({ code: "BAD_REQUEST", message: "This contract covers no property to inspect." });
    const label = line.kind === "SHARED" ? `${line.item} (shared)` : line.item;
    await ctx.db.$transaction(async (tx) => {
      for (const propertyId of targets) {
        await addToChecklist(tx, { propertyId, categoryId: line.categoryId }, "inventory", CONTRACT_CHECKLIST_AREA, { id: checklistIdFor(line.id), label, expected: line.quantity });
        await logAudit(tx, { actorId: ctx.session.user.id, entity: "Property", entityId: propertyId, summary: `Added to the inspection checklist from the contract: ${label}${line.quantity !== null ? ` (${line.quantity})` : ""}` });
      }
      await tx.contractInclusion.update({ where: { id: line.id }, data: { onChecklist: true } });
    });
    return { properties: targets.length };
  }),
});
