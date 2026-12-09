import { TRPCError } from "@trpc/server";

import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { presidentsBriefing } from "~/server/briefing";

/** Only for those let into the President's Briefing — Volki, Raphael and Brandon (doc §2.16). */
const briefingProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  const me = await ctx.db.user.findUnique({ where: { id: ctx.session.user.id }, select: { briefing: true } });
  if (!me?.briefing) throw new TRPCError({ code: "FORBIDDEN", message: "The President's Briefing is not open to you." });
  return next();
});

export const briefingRouter = createTRPCRouter({
  /** Whether the menu shows the briefing to this person. */
  canSee: protectedProcedure.query(async ({ ctx }) => {
    const me = await ctx.db.user.findUnique({ where: { id: ctx.session.user.id }, select: { briefing: true } });
    return Boolean(me?.briefing);
  }),
  get: briefingProcedure.query(({ ctx }) => presidentsBriefing(ctx.db)),
});
