import { PartnerKind, PartnerTopicStatus } from "generated/prisma";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { partnerTopicStatusLabels } from "~/lib/partners";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { logAudit } from "~/server/audit";

/**
 * Partners (doc §3.15, the owner 2026-12-17: "I am engaging with City and tourism officials in Los
 * Angeles… They are not properties or providers or clients" — "it should be linked to the event
 * please. Make a partners tab"): the city, tourism and other offices we work with on one event —
 * each with its people, what we are working on with it, and, elsewhere, its notes (§2.6), emails
 * and tasks (§2.8).
 */

const text = z.string().max(2000).optional();
const contactInput = z.object({
  name: z.string().trim().min(1, "A contact needs a name."),
  role: z.string().optional(),
  email: z.string().email("That email address does not look right.").optional().or(z.literal("")),
  phone: z.string().optional(),
});
const blank = (value: string | null | undefined) => (value?.trim() ? value.trim() : null);
const nameInput = z.string().trim().min(1, "A partner needs a name.").max(200);
const contactRows = (contacts: z.infer<typeof contactInput>[]) =>
  contacts.map((contact) => ({ name: contact.name.trim(), role: blank(contact.role), email: blank(contact.email), phone: blank(contact.phone) }));

async function refuseDuplicate(db: { partner: { findFirst: (args: object) => Promise<{ name: string } | null> } }, eventId: string, name: string, id?: string) {
  const duplicate = await db.partner.findFirst({ where: { eventId, ...(id && { id: { not: id } }), name: { equals: name, mode: "insensitive" } } });
  if (duplicate) throw new TRPCError({ code: "BAD_REQUEST", message: `"${duplicate.name}" is already a partner on this event.` });
}

export const partnerRouter = createTRPCRouter({
  /** One event's partners (or, for the task form's picker, every event's), with their people and what is open with them. */
  list: protectedProcedure.input(z.object({ eventId: z.string().optional() }).default({})).query(({ ctx, input }) =>
    ctx.db.partner.findMany({
      where: input.eventId ? { eventId: input.eventId } : undefined,
      orderBy: { name: "asc" },
      include: {
        event: { select: { id: true, name: true } },
        contacts: { orderBy: { name: "asc" } },
        topics: { where: { status: { not: "CLOSED" } }, orderBy: { updatedAt: "desc" }, select: { id: true, title: true, status: true } },
        _count: { select: { tasks: { where: { private: false, status: { not: "DONE" } } } } },
      },
    }),
  ),

  byId: protectedProcedure.input(z.object({ id: z.string() })).query(({ ctx, input }) =>
    ctx.db.partner.findUnique({
      where: { id: input.id },
      include: {
        contacts: { orderBy: { name: "asc" } },
        event: { select: { id: true, name: true } },
        topics: { orderBy: [{ status: "asc" }, { updatedAt: "desc" }] },
      },
    }),
  ),

  create: protectedProcedure
    .input(z.object({ eventId: z.string(), name: nameInput, kind: z.nativeEnum(PartnerKind), about: text, contacts: z.array(contactInput).max(30).default([]) }))
    .mutation(async ({ ctx, input }) => {
      await refuseDuplicate(ctx.db, input.eventId, input.name);
      const created = await ctx.db.partner.create({
        data: { eventId: input.eventId, name: input.name, kind: input.kind, about: blank(input.about), contacts: { create: contactRows(input.contacts) } },
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Partner", entityId: created.id, summary: "Added" });
      return created;
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        name: nameInput,
        kind: z.nativeEnum(PartnerKind),
        about: text,
        website: text,
        email: z.string().email("That email address does not look right.").optional().or(z.literal("")),
        phone: text,
        notes: text,
        contacts: z.array(contactInput).max(30).default([]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, contacts, name, kind, ...rest } = input;
      const before = await ctx.db.partner.findUniqueOrThrow({ where: { id }, select: { eventId: true, contacts: { select: { name: true } } } });
      await refuseDuplicate(ctx.db, before.eventId, name, id);
      return ctx.db.$transaction(async (tx) => {
        await tx.partnerContact.deleteMany({ where: { partnerId: id } });
        const updated = await tx.partner.update({
          where: { id },
          data: { name, kind, ...Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, blank(value)])), contacts: { create: contactRows(contacts) } },
        });
        const had = new Set(before.contacts.map((contact) => contact.name));
        const now = new Set(contacts.map((contact) => contact.name.trim()));
        const people = [...[...now].filter((one) => !had.has(one)).map((one) => `Contact added: ${one}`), ...[...had].filter((one) => !now.has(one)).map((one) => `Contact taken off: ${one}`)];
        await logAudit(tx, { actorId: ctx.session.user.id, entity: "Partner", entityId: id, summary: "Updated", changes: people.join("\n") || null });
        return updated;
      });
    }),

  /** One person added, the others kept — for Claude, which adds the person it is writing to. */
  addContact: protectedProcedure.input(contactInput.extend({ partnerId: z.string() })).mutation(async ({ ctx, input }) => {
    const { partnerId, ...contact } = input;
    const made = await ctx.db.partnerContact.create({ data: { partnerId, ...contactRows([contact])[0]! } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Partner", entityId: partnerId, summary: `Contact added: ${made.name}${made.role ? ` (${made.role})` : ""}` });
    return made;
  }),

  /** Something we are working on with them — added, or (with an id) changed. */
  saveTopic: protectedProcedure
    .input(z.object({ id: z.string().optional(), partnerId: z.string(), title: z.string().trim().min(1, "Say what it is about.").max(300), status: z.nativeEnum(PartnerTopicStatus), notes: z.string().max(5000).optional() }))
    .mutation(async ({ ctx, input }) => {
      if (input.id) {
        const before = await ctx.db.partnerTopic.findUniqueOrThrow({ where: { id: input.id } });
        if (before.partnerId !== input.partnerId) throw new TRPCError({ code: "BAD_REQUEST", message: "That topic is not this partner's." });
        const topic = await ctx.db.partnerTopic.update({ where: { id: input.id }, data: { title: input.title, status: input.status, notes: blank(input.notes) } });
        const moved = before.status !== topic.status ? ` — ${partnerTopicStatusLabels[before.status]} → ${partnerTopicStatusLabels[topic.status]}` : "";
        await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Partner", entityId: input.partnerId, summary: `Topic changed: ${topic.title}${moved}`, changes: before.notes !== topic.notes ? `Where it stands: ${topic.notes ?? "—"}` : null });
        return topic;
      }
      const topic = await ctx.db.partnerTopic.create({ data: { partnerId: input.partnerId, title: input.title, status: input.status, notes: blank(input.notes) } });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Partner", entityId: input.partnerId, summary: `Topic added: ${topic.title} (${partnerTopicStatusLabels[topic.status]})` });
      return topic;
    }),

  removeTopic: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const topic = await ctx.db.partnerTopic.delete({ where: { id: input.id } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Partner", entityId: topic.partnerId, summary: `Topic removed: ${topic.title}` });
  }),

  remove: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const partner = await ctx.db.partner.delete({ where: { id: input.id } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Partner", entityId: partner.id, summary: `Deleted: ${partner.name}` });
    return { eventId: partner.eventId };
  }),
});
