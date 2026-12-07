import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { parseDay } from "~/lib/dates";
import { FILE_LINK_MESSAGE, isFileLink } from "~/lib/file-link";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { logAudit } from "~/server/audit";

/**
 * Reports on an event (doc §3.13, the owner 2026-12-07: "Sometimes we go
 * explore areas and have feedback reports. This is on the Event, can we make a
 * space for this"): what was seen exploring an area, in words, with the files
 * and links that go with it. Anyone signed in reads, adds and changes them.
 */

const blank = (value: string | null | undefined) => (value?.trim() ? value.trim() : null);

const fields = z.object({
  title: z.string().trim().min(1, "A report needs a title.").max(200),
  area: z.string().max(300).optional(),
  reportedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the day."),
  people: z.string().max(300).optional(),
  body: z.string().max(100_000).optional(),
  files: z.array(z.string().trim().max(2000).refine(isFileLink, FILE_LINK_MESSAGE)).max(50).default([]),
});

const data = (input: z.infer<typeof fields>) => ({
  title: input.title,
  area: blank(input.area),
  reportedOn: parseDay(input.reportedOn),
  people: blank(input.people),
  body: blank(input.body),
  files: input.files.filter(Boolean),
});

const select = {
  id: true,
  eventId: true,
  title: true,
  area: true,
  reportedOn: true,
  people: true,
  body: true,
  files: true,
  createdAt: true,
  updatedAt: true,
  author: { select: { id: true, name: true } },
} as const;

/** The kinds of update that are a report of a meeting, a call or an inspection (doc §2.6). */
const REPORT_KINDS = ["MEETING", "CALL", "SITE_INSPECTION"] as const;

export const eventReportRouter = createTRPCRouter({
  /**
   * Meeting feedback, call summaries and site inspection feedback about the event (the owner,
   * 2026-12-07: "We should also house sites inspection and meeting reports here, for easy
   * access. Keep them on the property page but show them here as well"): those on a property
   * on its board, a provider of one, one of its contractors or one of its sales requests —
   * written there, shown here too. The latest first.
   */
  meetings: protectedProcedure.input(z.object({ eventId: z.string() })).query(({ ctx, input }) => {
    const onEvent = { scoutingEntries: { some: { eventId: input.eventId } } };
    return ctx.db.update.findMany({
      where: {
        kind: { in: [...REPORT_KINDS] },
        parentId: null,
        OR: [{ property: onEvent }, { provider: { properties: { some: onEvent } } }, { contractor: { eventId: input.eventId } }, { salesRequest: { eventId: input.eventId } }],
      },
      orderBy: { createdAt: "desc" },
      take: 300,
      select: {
        id: true,
        kind: true,
        body: true,
        happenedOn: true,
        createdAt: true,
        fileUrl: true,
        author: { select: { id: true, name: true } },
        property: { select: { id: true, name: true } },
        provider: { select: { id: true, name: true } },
        contractor: { select: { id: true, name: true } },
        salesRequest: { select: { id: true, client: { select: { name: true } } } },
      },
    });
  }),

  /** An event's reports, the latest day first. */
  list: protectedProcedure.input(z.object({ eventId: z.string() })).query(({ ctx, input }) =>
    ctx.db.eventReport.findMany({ where: { eventId: input.eventId }, orderBy: [{ reportedOn: "desc" }, { createdAt: "desc" }], select }),
  ),

  create: protectedProcedure.input(fields.extend({ eventId: z.string() })).mutation(async ({ ctx, input }) => {
    const event = await ctx.db.event.findUnique({ where: { id: input.eventId }, select: { id: true } });
    if (!event) throw new TRPCError({ code: "NOT_FOUND", message: "That event no longer exists." });
    return ctx.db.$transaction(async (tx) => {
      const report = await tx.eventReport.create({ data: { eventId: input.eventId, authorId: ctx.session.user.id, ...data(input) }, select });
      await logAudit(tx, { actorId: ctx.session.user.id, entity: "Event", entityId: input.eventId, summary: `Reports: “${report.title}” added` });
      return report;
    });
  }),

  update: protectedProcedure.input(fields.extend({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const before = await ctx.db.eventReport.findUnique({ where: { id: input.id }, select: { eventId: true } });
    if (!before) throw new TRPCError({ code: "NOT_FOUND", message: "That report was deleted." });
    return ctx.db.$transaction(async (tx) => {
      const report = await tx.eventReport.update({ where: { id: input.id }, data: data(input), select });
      await logAudit(tx, { actorId: ctx.session.user.id, entity: "Event", entityId: before.eventId, summary: `Reports: “${report.title}” changed` });
      return report;
    });
  }),

  remove: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const report = await ctx.db.eventReport.findUnique({ where: { id: input.id }, select: { eventId: true, title: true } });
    if (!report) return { ok: true };
    await ctx.db.$transaction(async (tx) => {
      await tx.eventReport.delete({ where: { id: input.id } });
      await logAudit(tx, { actorId: ctx.session.user.id, entity: "Event", entityId: report.eventId, summary: `Reports: “${report.title}” deleted` });
    });
    return { ok: true };
  }),
});
