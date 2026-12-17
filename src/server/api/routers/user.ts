import { PhoneKind, type Prisma, UserStatus } from "generated/prisma";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { customStatusMaxLength, customStatusOf, presenceOf } from "~/lib/team";
import { adminProcedure, createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { logAudit } from "~/server/audit";
import { isTeamAddress, normaliseEmail } from "~/server/auth/approved";
import { makeSignInLink, SIGN_IN_LINK_HOURS } from "~/server/auth/sign-in-link";
import { welcomeEmail } from "~/server/auth/welcome-email";
import { appUrl, sendEmailReporting } from "~/server/email";

/** A time limit must still be ahead of us, and within a year. */
const futureDate = z
  .date()
  .refine((date) => date.getTime() > Date.now(), "That time has already passed.")
  .refine(
    (date) => date.getTime() < Date.now() + 366 * 24 * 60 * 60 * 1000,
    "Choose a time within the next year.",
  );

/** A person as the screen needs them: their dot and their status, worked out now. */
function withStatus<
  T extends Parameters<typeof presenceOf>[0] & Parameters<typeof customStatusOf>[0],
>(person: T) {
  const presence = presenceOf(person);
  return {
    ...person,
    presence,
    // When the dot goes back to automatic, if it was set by hand with a limit.
    presenceUntil: presence === person.status ? person.statusUntil : null,
    customStatus: customStatusOf(person),
  };
}

const profileSelect = {
  id: true,
  admin: true,
  seesPosition: true,
  name: true,
  email: true,
  image: true,
  jobTitle: true,
  lastSeenAt: true,
  status: true,
  statusUntil: true,
  customStatusEmoji: true,
  customStatusText: true,
  customStatusUntil: true,
  eventStartTab: true,
  phones: {
    orderBy: { position: "asc" },
    select: { id: true, number: true, kind: true },
  },
} as const;

/** Emails "Welcome to We Lodge OS" to someone on the approved list, from the colleague who sends it. */
async function sendWelcome(db: Prisma.TransactionClient, id: string, senderId: string) {
  const [approved, sender] = await Promise.all([
    db.approvedSignIn.findUniqueOrThrow({ where: { id } }),
    db.user.findUniqueOrThrow({ where: { id: senderId }, select: { name: true, email: true } }),
  ]);
  const from = sender.name ?? sender.email ?? "We Lodge";
  const message = welcomeEmail({ email: approved.email, base: appUrl(), from, team: isTeamAddress(approved.email) });
  const result = await sendEmailReporting({ to: approved.email, replyTo: sender.email ?? undefined, ...message });
  if (result.ok) {
    await db.approvedSignIn.update({ where: { id }, data: { welcomeSentAt: new Date() } });
    await logAudit(db, { actorId: senderId, entity: "ApprovedSignIn", entityId: id, summary: `Welcome email sent to ${approved.email}` });
  }
  return result;
}

export const userRouter = createTRPCRouter({
  /** People outside We Lodge who may sign in (doc §2.5), newest first, and whether each has yet. */
  approvedSignIns: protectedProcedure.query(async ({ ctx }) => {
    const approved = await ctx.db.approvedSignIn.findMany({
      orderBy: { createdAt: "desc" },
      select: { id: true, email: true, note: true, createdAt: true, welcomeSentAt: true, addedBy: { select: { name: true, email: true } } },
    });
    const users = await ctx.db.user.findMany({
      where: { email: { in: approved.map((one) => one.email), mode: "insensitive" } },
      select: { email: true, name: true },
    });
    return approved.map((one) => {
      const user = users.find((u) => u.email?.toLowerCase() === one.email);
      return { ...one, team: isTeamAddress(one.email), signedIn: Boolean(user), name: user?.name ?? null };
    });
  }),

  /**
   * Add someone to the list (the owner 2026-12-03): from outside We Lodge, it lets them sign in;
   * a @welodge.net address can sign in anyway, and is added so it can be sent the welcome email
   * too (the owner 2026-12-08).
   */
  approveSignIn: adminProcedure
    .input(
      z.object({
        email: z.string().trim().email("That is not an email address."),
        note: z.string().trim().max(200).optional(),
        /** Email them "Welcome to We Lodge OS" straight away. */
        welcome: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const email = normaliseEmail(input.email);
      if (isTeamAddress(email)) {
        const removed = await ctx.db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" }, removedAt: { not: null } }, select: { id: true, name: true } });
        if (removed) throw new TRPCError({ code: "BAD_REQUEST", message: `${removed.name ?? email} was removed from the team — bring them back under Removed from the team.` });
      }
      const existing = await ctx.db.approvedSignIn.findUnique({ where: { email } });
      if (existing) throw new TRPCError({ code: "CONFLICT", message: `${email} is already on the list.` });
      const added = await ctx.db.$transaction(async (tx) => {
        const added = await tx.approvedSignIn.create({
          data: { email, note: input.note || null, addedById: ctx.session.user.id },
        });
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "ApprovedSignIn",
          entityId: added.id,
          summary: `${isTeamAddress(email) ? `${email} added to the team list` : `${email} may now sign in`}${input.note ? ` (${input.note})` : ""}`,
        });
        return added;
      });
      const welcome = input.welcome ? await sendWelcome(ctx.db, added.id, ctx.session.user.id) : null;
      return { ...added, welcomed: welcome?.ok ?? false, welcomeProblem: welcome && !welcome.ok ? (welcome.reason ?? "It could not be sent.") : null };
    }),

  /**
   * A one-time sign-in link to send by hand (text, WhatsApp) when their sign-in emails do not
   * arrive (the owner 2026-12-03). Only for someone on the list; it works once, for a day.
   */
  makeSignInLink: adminProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const approved = await ctx.db.approvedSignIn.findUnique({ where: { id: input.id } });
    if (!approved) throw new TRPCError({ code: "NOT_FOUND", message: "They are no longer on the list." });
    const url = await makeSignInLink(approved.email);
    await logAudit(ctx.db, {
      actorId: ctx.session.user.id,
      entity: "ApprovedSignIn",
      entityId: approved.id,
      summary: `One-time sign-in link made for ${approved.email}`,
    });
    return { url, email: approved.email, hours: SIGN_IN_LINK_HOURS };
  }),

  /** Send "Welcome to We Lodge OS" (again) to someone on the list. */
  sendWelcome: adminProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const sent = await sendWelcome(ctx.db, input.id, ctx.session.user.id);
    if (!sent.ok) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: `The welcome email was not sent. ${sent.reason ?? ""}`.trim() });
    return { ok: true };
  }),

  /**
   * Take someone off the list: they cannot sign in again, they are signed out everywhere now, and
   * Claude can no longer work in OS for them. What they did stays, in their name.
   */
  removeSignIn: adminProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const approved = await ctx.db.approvedSignIn.findUnique({ where: { id: input.id } });
    if (!approved) throw new TRPCError({ code: "NOT_FOUND", message: "Already taken off the list." });
    return ctx.db.$transaction(async (tx) => {
      await tx.approvedSignIn.delete({ where: { id: approved.id } });
      // A @welodge.net address can sign in without the list: taking it off only tidies the list.
      // Stopping a colleague is "Remove from the team" on their card.
      if (isTeamAddress(approved.email)) {
        await logAudit(tx, { actorId: ctx.session.user.id, entity: "ApprovedSignIn", entityId: approved.id, summary: `${approved.email} taken off the list` });
        return { ok: true };
      }
      const user = await tx.user.findFirst({ where: { email: { equals: approved.email, mode: "insensitive" } }, select: { id: true } });
      if (user && user.id !== ctx.session.user.id) {
        await tx.session.deleteMany({ where: { userId: user.id } });
        await tx.mcpToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      await logAudit(tx, {
        actorId: ctx.session.user.id,
        entity: "ApprovedSignIn",
        entityId: approved.id,
        summary: `${approved.email} can no longer sign in, and was signed out`,
      });
      return { ok: true };
    });
  }),

  /** My connections to Claude (doc §2.10): each live one, when made and last used. */
  claudeConnections: protectedProcedure.query(async ({ ctx }) => {
    const tokens = await ctx.db.mcpToken.findMany({
      where: { userId: ctx.session.user.id, revokedAt: null, refreshExpiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true, lastUsedAt: true, client: { select: { id: true, name: true } } },
    });
    return tokens;
  }),

  /** Disconnect Claude: every key it holds for me stops working at once. */
  disconnectClaude: protectedProcedure.input(z.object({ clientId: z.string().optional() })).mutation(async ({ ctx, input }) => {
    const { count } = await ctx.db.mcpToken.updateMany({
      where: { userId: ctx.session.user.id, revokedAt: null, ...(input.clientId && { clientId: input.clientId }) },
      data: { revokedAt: new Date() },
    });
    if (count) await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "User", entityId: ctx.session.user.id, summary: "Disconnected Claude from their account" });
    return { disconnected: count };
  }),

  /** The We Lodge reps, for the owner pickers on both axes (doc §4.7). */
  list: protectedProcedure.query(({ ctx }) =>
    ctx.db.user.findMany({
      where: { removedAt: null },
      orderBy: [{ name: "asc" }, { email: "asc" }],
      select: { id: true, name: true, email: true },
    }),
  ),

  /** The team directory: everyone's contact details (doc §2.7). */
  directory: protectedProcedure.query(async ({ ctx }) => {
    const people = await ctx.db.user.findMany({
      where: { removedAt: null },
      orderBy: [{ name: "asc" }, { email: "asc" }],
      select: profileSelect,
    });
    return people.map(withStatus);
  }),

  /** Removed from the team (2026-12-07), newest first — for an admin to bring back. */
  removedMembers: protectedProcedure.query(({ ctx }) =>
    ctx.db.user.findMany({ where: { removedAt: { not: null } }, orderBy: { removedAt: "desc" }, select: { id: true, name: true, email: true, removedAt: true } }),
  ),

  /**
   * Remove someone from the team (the owner, 2026-12-07: "we should be able to delete and add team
   * members"): they cannot sign in again — a @welodge.net address included — are signed out
   * everywhere now, Claude can no longer work in OS for them, and they leave the team lists, the
   * pickers, the team tags and every email. Their tasks, updates and history stay, in their name.
   */
  removeMember: adminProcedure.input(z.object({ userId: z.string() })).mutation(async ({ ctx, input }) => {
    if (input.userId === ctx.session.user.id) throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot remove yourself." });
    const user = await ctx.db.user.findUnique({ where: { id: input.userId }, select: { id: true, name: true, email: true, removedAt: true } });
    if (!user || user.removedAt) throw new TRPCError({ code: "NOT_FOUND", message: "Already removed." });
    return ctx.db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { removedAt: new Date(), admin: false, teamTags: { set: [] } } });
      await tx.session.deleteMany({ where: { userId: user.id } });
      await tx.mcpToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      if (user.email) await tx.approvedSignIn.deleteMany({ where: { email: normaliseEmail(user.email) } });
      await logAudit(tx, { actorId: ctx.session.user.id, entity: "User", entityId: user.id, summary: `${user.name ?? user.email} removed from the team, and signed out` });
      return { ok: true };
    });
  }),

  /** Bring a removed colleague back: they can sign in again (someone from outside goes back on the list). */
  restoreMember: adminProcedure.input(z.object({ userId: z.string() })).mutation(async ({ ctx, input }) => {
    const user = await ctx.db.user.findUnique({ where: { id: input.userId }, select: { id: true, name: true, email: true, removedAt: true } });
    if (!user?.removedAt) throw new TRPCError({ code: "NOT_FOUND", message: "They are on the team." });
    return ctx.db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { removedAt: null } });
      if (user.email && !isTeamAddress(user.email)) {
        await tx.approvedSignIn.upsert({ where: { email: normaliseEmail(user.email) }, create: { email: normaliseEmail(user.email), addedById: ctx.session.user.id }, update: {} });
      }
      await logAudit(tx, { actorId: ctx.session.user.id, entity: "User", entityId: user.id, summary: `${user.name ?? user.email} back on the team` });
      return { ok: true };
    });
  }),

  /** Make a colleague an admin, or not (2026-12-07). Not yourself — so the last admin cannot lock everyone out. */
  setAdmin: adminProcedure.input(z.object({ userId: z.string(), on: z.boolean() })).mutation(async ({ ctx, input }) => {
    if (input.userId === ctx.session.user.id) throw new TRPCError({ code: "BAD_REQUEST", message: "Another admin has to change that for you." });
    const user = await ctx.db.user.update({ where: { id: input.userId, removedAt: null }, data: { admin: input.on }, select: { name: true, email: true } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "User", entityId: input.userId, summary: `${user.name ?? user.email} ${input.on ? "is now an admin" : "is no longer an admin"}` });
    return { ok: true };
  }),


  /** The signed-in person's own profile. */
  me: protectedProcedure.query(async ({ ctx }) => {
    const me = await ctx.db.user.findUniqueOrThrow({
      where: { id: ctx.session.user.id },
      select: profileSelect,
    });
    return withStatus(me);
  }),

  /** The tab events open on for them (doc §3.10): Properties ("") or another. */
  setEventStartTab: protectedProcedure
    .input(z.object({ tab: z.enum(["", "inventory", "deadlines", "position", "providers", "contractors", "partners", "operations", "reports", "details"]) }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.user.update({ where: { id: ctx.session.user.id }, data: { eventStartTab: input.tab || null } });
      return { ok: true };
    }),

  /** "I am still here" — sent by an open tab while its person is using it. */
  heartbeat: protectedProcedure.mutation(async ({ ctx }) => {
    await ctx.db.user.update({
      where: { id: ctx.session.user.id },
      data: { lastSeenAt: new Date() },
    });
  }),

  /**
   * Set a status by hand — Do not disturb or Away — or go back to automatic
   * with `null`. The menu sets them until changed; a time limit is accepted
   * for when one is offered.
   */
  setStatus: protectedProcedure
    .input(z.object({ status: z.nativeEnum(UserStatus).nullable(), until: futureDate.nullable() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.user.update({
        where: { id: ctx.session.user.id },
        data: {
          status: input.status,
          statusUntil: input.status ? input.until : null,
          // Choosing a status is itself using the system.
          lastSeenAt: new Date(),
        },
      });
    }),

  /** A status in your own words, with an emoji; `null` clears it. */
  setCustomStatus: protectedProcedure
    .input(
      z
        .object({
          emoji: z.string().trim().min(1).max(16),
          text: z
            .string()
            .trim()
            .min(1, "Write a status, or clear it.")
            .max(customStatusMaxLength, `A status can be at most ${customStatusMaxLength} characters.`),
          until: futureDate.nullable(),
        })
        .nullable(),
    )
    .mutation(async ({ ctx, input }) => {
      await ctx.db.user.update({
        where: { id: ctx.session.user.id },
        data: {
          customStatusEmoji: input?.emoji ?? null,
          customStatusText: input?.text ?? null,
          customStatusUntil: input?.until ?? null,
        },
      });
    }),

  /**
   * Save one's own profile. Nobody can edit somebody else's, and the email is
   * not editable at all: it is the Google account the person signs in with.
   * Phone numbers are replaced as a list, in the order given.
   */
  updateProfile: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(1, "Please enter your name.").max(120),
        jobTitle: z.string().trim().max(120),
        phones: z
          .array(
            z.object({
              number: z
                .string()
                .trim()
                .min(1, "A phone number cannot be empty.")
                .max(40)
                .regex(/^[+0-9 ()./-]+$/, "A phone number can only hold digits, spaces and + ( ) - . /"),
              kind: z.nativeEnum(PhoneKind),
            }),
          )
          .max(20),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const before = await ctx.db.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, jobTitle: true, phones: { select: { number: true }, orderBy: { position: "asc" } } } });
      await ctx.db.$transaction([
        ctx.db.userPhone.deleteMany({ where: { userId } }),
        ctx.db.user.update({
          where: { id: userId },
          data: {
            name: input.name,
            jobTitle: input.jobTitle || null,
            phones: {
              create: input.phones.map((phone, position) => ({ ...phone, position })),
            },
          },
        }),
      ]);
      const after = await ctx.db.user.findUniqueOrThrow({ where: { id: userId }, select: profileSelect });
      const changes = [
        (before.name ?? "") !== input.name ? `Name: ${before.name ?? "—"} → ${input.name}` : null,
        (before.jobTitle ?? "") !== (input.jobTitle || "") ? `Role: ${before.jobTitle ?? "—"} → ${input.jobTitle || "—"}` : null,
        before.phones.map((phone) => phone.number).join(", ") !== input.phones.map((phone) => phone.number).join(", ")
          ? `Phones: ${before.phones.map((phone) => phone.number).join(", ") || "—"} → ${input.phones.map((phone) => phone.number).join(", ") || "—"}`
          : null,
      ].filter(Boolean);
      if (changes.length) await logAudit(ctx.db, { actorId: userId, entity: "User", entityId: userId, summary: "Own profile changed", changes: changes.join("\n") });
      return after;
    }),
});
