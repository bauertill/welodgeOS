import { z } from "zod";
import type { PrismaClient } from "generated/prisma";

import { TRPCError } from "@trpc/server";

import {
  availability,
  clientPositions,
  deadlines,
  exposure,
  financials,
  positionByNight,
  summarise,
} from "~/lib/reporting";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { deadlineOwners } from "~/server/deadlines";
import { usdRates } from "~/server/exchange-rates";
import { flatten, nightInclude } from "~/server/inventory";
import { lockContractRates } from "~/server/locked-rates";

/**
 * The derived views of §5 and the money of §7. Every figure is computed from
 * the room-nights on read — nothing here is stored, so a report cannot drift
 * from the position it describes.
 */

const scope = z.object({
  eventId: z.string(),
  propertyId: z.string().optional(),
  categoryId: z.string().optional(),
  clientId: z.string().optional(),
});

type Scope = z.infer<typeof scope>;

/**
 * The Position tab's figures — exposure, the money, each client's margin — are for management only
 * (the owner, 2026-12-14: "only Ami, Volki, Brandon and Raphael should see it"): those marked
 * seesPosition. The headline counts and what can still be offered stay open to the team.
 */
const positionProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  const me = await ctx.db.user.findUnique({ where: { id: ctx.session.user.id }, select: { seesPosition: true } });
  if (!me?.seesPosition) throw new TRPCError({ code: "FORBIDDEN", message: "The position is not open to you." });
  return next();
});

/** Every report reads the same nights through the same filter. */
async function load(db: PrismaClient, input: Scope) {
  const nights = await db.roomNight.findMany({
    where: {
      eventId: input.eventId,
      slot: {
        categoryId: input.categoryId,
        category: { propertyId: input.propertyId },
      },
      ...(input.clientId
        ? {
            OR: [
              { clientId: input.clientId },
              { requests: { some: { clientId: input.clientId } } },
            ],
          }
        : {}),
    },
    include: nightInclude,
    orderBy: [{ slotId: "asc" }, { date: "asc" }],
  });
  return nights.map(flatten);
}

export const reportingRouter = createTRPCRouter({
  /** The headline numbers: what we hold, what we promised, where we are exposed. */
  summary: protectedProcedure
    .input(scope)
    .query(async ({ ctx, input }) => summarise(await load(ctx.db, input))),

  /** §5.1 — counts and net position for every (property, category, night). */
  position: positionProcedure
    .input(scope)
    .query(async ({ ctx, input }) => positionByNight(await load(ctx.db, input))),

  /** §5.2 — every night where the sales position is stronger than the supply. */
  exposure: positionProcedure
    .input(scope)
    .query(async ({ ctx, input }) => exposure(await load(ctx.db, input))),

  /**
   * §5.3 — what a rep can still offer. Two figures on purpose: the optimistic
   * one that assumes blocks lapse, and the conservative one that does not.
   */
  availability: protectedProcedure
    .input(
      scope.extend({
        checkIn: z.date().optional(),
        checkOut: z.date().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const nights = await load(ctx.db, input);
      const window =
        input.checkIn && input.checkOut
          ? { checkIn: input.checkIn, checkOut: input.checkOut }
          : undefined;
      return availability(nights, window);
    }),

  /**
   * §4.6 — everything expiring, soonest first, with the value at stake, and
   * each one's owner: who is emailed a month, a week and a day before.
   */
  deadlines: protectedProcedure
    .input(scope)
    .query(async ({ ctx, input }) => {
      const groups = deadlines(await load(ctx.db, input));
      const owners = await deadlineOwners(ctx.db, input.eventId, groups);
      const ids = [...new Set([...owners.values()].flat())];
      const people = ids.length ? await ctx.db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : [];
      const names = new Map(people.map((person) => [person.id, person.name ?? person.email ?? "Someone"]));
      return groups.map((group) => ({
        ...group,
        owners: (owners.get(group.key) ?? []).map((id) => ({ id, name: names.get(id) ?? "Someone" })),
        /** Named on the nights themselves, rather than stood in for. */
        ownerNamed: group.ownerIds.length > 0,
      }));
    }),

  /**
   * §7 — committed cost, contracted revenue, margin, cost at risk, idle cost.
   * A margin bought and sold in different currencies uses the rate locked when
   * its contract was signed, else today's.
   */
  financials: positionProcedure
    .input(scope)
    .query(async ({ ctx, input }) => {
      // Lock any newly signed contract's rate before the nights are read.
      await lockContractRates(ctx.db);
      const [nights, rates] = await Promise.all([load(ctx.db, input), usdRates()]);
      return financials(nights, rates);
    }),

  /** Each client's nights and margin at the event (the owner, 2026-12-14). */
  byClient: positionProcedure.input(scope).query(async ({ ctx, input }) => {
    await lockContractRates(ctx.db);
    const [nights, rates] = await Promise.all([load(ctx.db, input), usdRates()]);
    return clientPositions(nights, rates);
  }),
});
