import { randomBytes } from "crypto";

import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { contractingFields } from "~/lib/contracting";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "~/server/api/trpc";
import { logAudit } from "~/server/audit";
import { deliverImmediate, notify } from "~/server/notify";

/**
 * Providers (doc §3.9): the chain or group a property belongs to, with its own
 * contacts and contracting details for the rare group that signs one contract
 * for several of its hotels.
 */

const text = z.string().max(2000).optional();
const contracting = z.object(
  Object.fromEntries(contractingFields.map(({ key }) => [key, text])) as Record<
    (typeof contractingFields)[number]["key"],
    typeof text
  >,
);
const contactInput = z.object({
  name: z.string().trim().min(1, "A contact needs a name."),
  role: z.string().optional(),
  email: z.string().email("That email address does not look right.").optional().or(z.literal("")),
  phone: z.string().optional(),
});

const blank = (value: string | null | undefined) => (value?.trim() ? value.trim() : null);

export const providerRouter = createTRPCRouter({
  /** Every provider, with how many properties it has. */
  list: protectedProcedure.query(({ ctx }) =>
    ctx.db.provider.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { properties: true } } },
    }),
  ),

  /**
   * The Providers page (the owner, 2026-12-01: "we should have a space where the information
   * relating to that provider can be found"): every provider with its properties, the events
   * they are on, and how many contacts it has.
   */
  overview: protectedProcedure.query(({ ctx }) =>
    ctx.db.provider.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        website: true,
        _count: { select: { contacts: true, updates: true, siteVisits: true } },
        properties: {
          orderBy: { name: "asc" },
          select: { id: true, name: true, city: true, scoutingEntries: { select: { status: true, event: { select: { id: true, name: true } } } } },
        },
      },
    }),
  ),

  /** An event's providers (the owner, 2026-12-01: "add providers as a tab in the event"): those with a property on it, with those properties and its contacts. */
  forEvent: protectedProcedure.input(z.object({ eventId: z.string() })).query(({ ctx, input }) =>
    ctx.db.provider.findMany({
      where: { properties: { some: { scoutingEntries: { some: { eventId: input.eventId } } } } },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        website: true,
        contacts: { orderBy: { name: "asc" }, select: { id: true, name: true, role: true, email: true, phone: true } },
        _count: { select: { siteVisits: true } },
        properties: {
          where: { scoutingEntries: { some: { eventId: input.eventId } } },
          orderBy: { name: "asc" },
          select: { id: true, name: true, city: true, scoutingEntries: { where: { eventId: input.eventId }, select: { status: true } } },
        },
      },
    }),
  ),

  byId: protectedProcedure.input(z.object({ id: z.string() })).query(({ ctx, input }) =>
    ctx.db.provider.findUnique({
      where: { id: input.id },
      include: {
        contacts: { orderBy: { name: "asc" } },
        properties: {
          orderBy: { name: "asc" },
          select: { id: true, name: true, city: true, type: true, scoutingEntries: { select: { status: true, event: { select: { id: true, name: true } } } } },
        },
      },
    }),
  ),

  create: protectedProcedure
    .input(z.object({ name: z.string().trim().min(1, "A provider needs a name.").max(200) }))
    .mutation(async ({ ctx, input }) => {
      const duplicate = await ctx.db.provider.findFirst({
        where: { name: { equals: input.name, mode: "insensitive" } },
      });
      if (duplicate) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `"${duplicate.name}" is already a provider.` });
      }
      const created = await ctx.db.provider.create({ data: { name: input.name } });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Provider", entityId: created.id, summary: "Added" });
      return created;
    }),

  /**
   * One person at the provider, added — or, the same person again (same email, else same
   * name), their details filled in — without touching the others (the owner 2026-12-08: Claude
   * adds contacts to properties and providers, not just clients).
   */
  addContact: protectedProcedure
    .input(
      z.object({
        providerId: z.string(),
        name: z.string().trim().min(1, "A contact needs a name.").max(200),
        role: z.string().max(200).optional(),
        email: z.string().email("That email address does not look right.").optional().or(z.literal("")),
        phone: z.string().max(100).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const owner = await tx.provider.findUnique({ where: { id: input.providerId }, select: { id: true } });
        if (!owner) throw new TRPCError({ code: "NOT_FOUND", message: "That provider no longer exists." });
        const email = blank(input.email);
        const existing = await tx.providerContact.findFirst({
          where: { providerId: owner.id, OR: [...(email ? [{ email: { equals: email, mode: "insensitive" as const } }] : []), { name: { equals: input.name.trim(), mode: "insensitive" as const } }] },
        });
        const given = { role: blank(input.role), email, phone: blank(input.phone) };
        const contact = existing
          ? await tx.providerContact.update({
              where: { id: existing.id },
              // The same name written differently keeps how it was written; found by email, it takes the new one.
              data: { name: existing.name.toLowerCase() === input.name.trim().toLowerCase() ? existing.name : input.name.trim(), ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== null)) },
            })
          : await tx.providerContact.create({ data: { providerId: owner.id, name: input.name.trim(), ...given } });
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "Provider",
          entityId: owner.id,
          summary: `Contact ${existing ? "updated" : "added"}: ${contact.name}`,
          changes: [contact.role, contact.email, contact.phone].filter(Boolean).join(" · ") || null,
        });
        return { contact, added: !existing };
      }),
    ),

  update: protectedProcedure
    .input(
      contracting.extend({
        id: z.string(),
        name: z.string().trim().min(1, "A provider needs a name.").max(200),
        website: text,
        notes: text,
        contacts: z.array(contactInput).default([]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, contacts, name, website, notes, ...details } = input;
      const duplicate = await ctx.db.provider.findFirst({
        where: { id: { not: id }, name: { equals: name, mode: "insensitive" } },
      });
      if (duplicate) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `"${duplicate.name}" is already a provider.` });
      }
      return ctx.db.$transaction(async (tx) => {
        await tx.providerContact.deleteMany({ where: { providerId: id } });
        const updated = await tx.provider.update({
          where: { id },
          data: {
            name,
            website: blank(website),
            notes: blank(notes),
            ...Object.fromEntries(Object.entries(details).map(([key, value]) => [key, blank(value)])),
            contacts: {
              create: contacts.map((contact) => ({
                name: contact.name.trim(),
                role: blank(contact.role),
                email: blank(contact.email),
                phone: blank(contact.phone),
              })),
            },
          },
        });
        await logAudit(tx, { actorId: ctx.session.user.id, entity: "Provider", entityId: id, summary: "Updated" });
        return updated;
      });
    }),

  // --- The provider fills in its contracting details by link (doc §3.9, the owner 2026-12-03) ---

  /** A link for the provider to fill in its contracting details; a new one replaces the old. */
  makeContractingLink: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const made = await ctx.db.provider.update({
      where: { id: input.id },
      data: { contractingToken: randomBytes(24).toString("base64url"), contractingLinkMadeAt: new Date(), contractingLinkMadeById: ctx.session.user.id },
      select: { contractingToken: true },
    });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Provider", entityId: input.id, summary: "Contracting details link made" });
    return made;
  }),

  switchOffContractingLink: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    await ctx.db.provider.update({ where: { id: input.id }, data: { contractingToken: null } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Provider", entityId: input.id, summary: "Contracting details link switched off" });
  }),

  /** The provider's form, by its link only: its name and its contracting details — nothing else of ours. */
  contractingForm: publicProcedure.input(z.object({ token: z.string().min(20).max(100) })).query(async ({ ctx, input }) => {
    const provider = await ctx.db.provider.findUnique({ where: { contractingToken: input.token } });
    if (!provider) throw new TRPCError({ code: "NOT_FOUND", message: "This link is not in use any more." });
    return {
      name: provider.name,
      submittedAt: provider.contractingSubmittedAt,
      values: Object.fromEntries(contractingFields.map(({ key }) => [key, provider[key] ?? ""])) as Record<(typeof contractingFields)[number]["key"], string>,
    };
  }),

  /** The provider sends its details: they land on the provider, the history says what changed, and whoever made the link is told. */
  submitContracting: publicProcedure
    .input(z.object({ token: z.string().min(20).max(100), values: contracting }))
    .mutation(async ({ ctx, input }) => {
      const email = input.values.contractEmail?.trim();
      if (email && !z.string().email().safeParse(email).success) throw new TRPCError({ code: "BAD_REQUEST", message: "The email address for contracts does not look right." });
      await ctx.db.$transaction(async (tx) => {
        const before = await tx.provider.findUnique({ where: { contractingToken: input.token } });
        if (!before) throw new TRPCError({ code: "NOT_FOUND", message: "This link is not in use any more." });
        const data = Object.fromEntries(contractingFields.map(({ key }) => [key, blank(input.values[key])])) as Record<(typeof contractingFields)[number]["key"], string | null>;
        await tx.provider.update({ where: { id: before.id }, data: { ...data, contractingSubmittedAt: new Date() } });
        const changes = contractingFields
          .filter(({ key }) => (before[key] ?? null) !== data[key])
          .map(({ key, label }) => `${label}: ${before[key] ?? "—"} → ${data[key] ?? "—"}`)
          .join("; ");
        await logAudit(tx, { actorId: null, entity: "Provider", entityId: before.id, summary: "Contracting details sent by the provider, through its link", changes: changes || "No changes" });
        await notify(tx, {
          to: [before.contractingLinkMadeById],
          actorId: null,
          kind: "PROPERTY_CONTRACTING_SENT",
          title: `${before.name} sent its contracting details`,
          link: `/providers/${before.id}`,
        });
      });
      await deliverImmediate(ctx.db);
      return { ok: true };
    }),

  /** Delete a provider. Its properties stay, with no provider. */
  remove: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    await ctx.db.provider.delete({ where: { id: input.id } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Provider", entityId: input.id, summary: "Deleted" });
  }),
});
