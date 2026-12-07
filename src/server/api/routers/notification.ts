import { EmailPreference } from "generated/prisma";
import { z } from "zod";

import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";

/** The bell (doc §2.9): your own notifications, newest first, and how you want them by email. */
export const notificationRouter = createTRPCRouter({
  mine: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const [items, unread] = await Promise.all([
      ctx.db.notification.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 30,
        include: { actor: { select: { id: true, name: true, email: true } } },
      }),
      ctx.db.notification.count({ where: { userId, readAt: null } }),
    ]);
    return { items, unread };
  }),

  markRead: protectedProcedure.input(z.object({ id: z.string() })).mutation(({ ctx, input }) =>
    ctx.db.notification.updateMany({ where: { id: input.id, userId: ctx.session.user.id, readAt: null }, data: { readAt: new Date() } }),
  ),

  /** Back to unread, from the bell — to come back to it later (2026-11-27). */
  markUnread: protectedProcedure.input(z.object({ id: z.string() })).mutation(({ ctx, input }) =>
    ctx.db.notification.updateMany({ where: { id: input.id, userId: ctx.session.user.id }, data: { readAt: null } }),
  ),

  markAllRead: protectedProcedure.mutation(({ ctx }) =>
    ctx.db.notification.updateMany({ where: { userId: ctx.session.user.id, readAt: null }, data: { readAt: new Date() } }),
  ),

  emailPreference: protectedProcedure.query(async ({ ctx }) => {
    const me = await ctx.db.user.findUniqueOrThrow({ where: { id: ctx.session.user.id }, select: { emailNotifications: true } });
    return me.emailNotifications;
  }),

  /** The morning summary: on or off, and the time zone it follows (doc §2.9). */
  summary: protectedProcedure.query(async ({ ctx }) => {
    const me = await ctx.db.user.findUniqueOrThrow({ where: { id: ctx.session.user.id }, select: { dailySummary: true, timeZone: true } });
    return me;
  }),

  /** The 14:00 email of tasks given to them since the day before (2026-12-07). */
  taskDigest: protectedProcedure.query(async ({ ctx }) => {
    const me = await ctx.db.user.findUniqueOrThrow({ where: { id: ctx.session.user.id }, select: { taskDigest: true } });
    return me.taskDigest;
  }),

  setTaskDigest: protectedProcedure.input(z.object({ on: z.boolean() })).mutation(({ ctx, input }) =>
    ctx.db.user.update({ where: { id: ctx.session.user.id }, data: { taskDigest: input.on }, select: { taskDigest: true } }),
  ),

  setSummary: protectedProcedure.input(z.object({ on: z.boolean() })).mutation(({ ctx, input }) =>
    ctx.db.user.update({ where: { id: ctx.session.user.id }, data: { dailySummary: input.on }, select: { dailySummary: true } }),
  ),

  /** Their browser's time zone, kept so the summary comes at 7:00 their time. */
  setTimeZone: protectedProcedure.input(z.object({ timeZone: z.string().min(1).max(64) })).mutation(async ({ ctx, input }) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: input.timeZone });
    } catch {
      return { ok: false };
    }
    await ctx.db.user.update({ where: { id: ctx.session.user.id }, data: { timeZone: input.timeZone } });
    return { ok: true };
  }),

  /** Your own link for clients to book a call with you (doc §4.11). */
  bookingLink: protectedProcedure.query(async ({ ctx }) => {
    const me = await ctx.db.user.findUniqueOrThrow({ where: { id: ctx.session.user.id }, select: { bookingLink: true } });
    return me.bookingLink ?? "";
  }),

  setBookingLink: protectedProcedure
    .input(
      z.object({
        link: z
          .string()
          .trim()
          .max(1000)
          .refine((value) => value === "" || /^https?:\/\//.test(value), "Paste the whole link, starting with https://"),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.user.update({ where: { id: ctx.session.user.id }, data: { bookingLink: input.link || null }, select: { bookingLink: true } }),
    ),

  setEmailPreference: protectedProcedure
    .input(z.object({ preference: z.nativeEnum(EmailPreference) }))
    .mutation(({ ctx, input }) =>
      ctx.db.user.update({ where: { id: ctx.session.user.id }, data: { emailNotifications: input.preference }, select: { emailNotifications: true } }),
    ),
});
