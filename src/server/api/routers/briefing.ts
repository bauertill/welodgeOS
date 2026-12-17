import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { starterRisks } from "~/lib/risks";
import { presidentsBriefing } from "~/server/briefing";
import { riskAnalysis } from "~/server/risks";

const score = z.number().int().min(1).max(5);
const riskInput = z.object({
  /** A starting risk's key, or a saved risk's id; empty for a new one. */
  ref: z.string().optional(),
  title: z.string().trim().min(1),
  category: z.string().trim().min(1),
  description: z.string().trim(),
  likelihood: score,
  impact: score,
  residualLikelihood: score.nullable(),
  residualImpact: score.nullable(),
  owner: z.string().trim(),
  controls: z.string().trim(),
  legal: z.string().trim(),
  status: z.enum(["OPEN", "WATCH", "CLOSED"]),
});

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
  /** The Risks tab: the register and what losing a client, a hotel or an event would cost. */
  risks: briefingProcedure.query(({ ctx }) => riskAnalysis(ctx.db)),
  /** Saves the board's view of a risk — a starting one (by its key) or one of their own. */
  saveRisk: briefingProcedure.input(riskInput).mutation(async ({ ctx, input }) => {
    const { ref, ...fields } = input;
    const data = { ...fields, description: fields.description || null, owner: fields.owner || null, controls: fields.controls || null, legal: fields.legal || null, updatedById: ctx.session.user.id };
    const starter = ref ? starterRisks.find((one) => one.key === ref) : undefined;
    // Not written to the team's activity: the register is seen only by those let into the briefing.
    return starter
      ? ctx.db.risk.upsert({ where: { key: starter.key }, create: { key: starter.key, ...data }, update: data })
      : ref
        ? ctx.db.risk.update({ where: { id: ref }, data })
        : ctx.db.risk.create({ data });
  }),
  /** Takes a risk off the register: a starting one is hidden (and can come back), one of their own is deleted. */
  removeRisk: briefingProcedure.input(z.object({ ref: z.string(), restore: z.boolean().default(false) })).mutation(async ({ ctx, input }) => {
    const starter = starterRisks.find((one) => one.key === input.ref);
    if (starter) {
      await ctx.db.risk.upsert({
          where: { key: starter.key },
          create: { key: starter.key, title: starter.title, category: starter.category, description: starter.description, likelihood: starter.likelihood, impact: starter.impact, controls: starter.controls, legal: starter.legal, hidden: !input.restore, updatedById: ctx.session.user.id },
          update: { hidden: !input.restore, updatedById: ctx.session.user.id },
      });
      return;
    }
    await ctx.db.risk.delete({ where: { id: input.ref } });
  }),
});
