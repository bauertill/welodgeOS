import { TRPCError } from "@trpc/server";
import { randomBytes } from "crypto";
import { Prisma, type PrismaClient } from "generated/prisma";
import { z } from "zod";

import { notesOf } from "~/lib/client-services";
import { CURRENCIES } from "~/lib/currency";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "~/server/api/trpc";
import { logAudit } from "~/server/audit";
import { usdRates } from "~/server/exchange-rates";

/**
 * Services arranged for a client besides the rooms (doc §4.15): on the sales request, each
 * with its supplier — one of the event's contractors, a property, or a name — its lines with
 * the supplier's price and the client's, and where it stands with the client.
 */

const lineInput = z.object({
  description: z.string().trim().min(1, "Say what each line is, like Car, airport → hotel").max(300),
  unit: z.string().trim().max(60).optional(),
  quantity: z.number().int().min(1, "Each line needs at least one").max(100000),
  costCents: z.number().int().min(0).max(1e11),
  priceCents: z.number().int().min(0).max(1e11),
});

const serviceInput = z.object({
  id: z.string().optional(),
  salesRequestId: z.string(),
  title: z.string().trim().min(1, "Give the service a name, like Airport transfers").max(200),
  payment: z.enum(["THROUGH_US", "DIRECT"]),
  contractorId: z.string().nullish(),
  propertyId: z.string().nullish(),
  supplierName: z.string().trim().max(200).optional(),
  quoteId: z.string().nullish(),
  currency: z.string().refine((value) => CURRENCIES.includes(value), "Choose a currency"),
  /** The supplier's currency when it is not the client's, with the rate the service is priced at. */
  supplierCurrency: z.string().nullish(),
  exchangeRate: z.number().positive().max(1e6).nullish(),
  inAgreement: z.boolean().default(false),
  /** Options the client chooses one of share a choice, like "Group B". */
  choice: z.string().trim().max(120).optional(),
  /** A heading on the proposal over several services, like "Airport transfers GIG ⇄ hotel". */
  section: z.string().trim().max(200).optional(),
  description: z.string().trim().max(4000).optional(),
  notes: z.string().trim().max(4000).optional(),
  lines: z.array(lineInput).min(1, "A service needs at least one line").max(100),
});

const include = {
  lines: { orderBy: { position: "asc" } },
  contractor: { select: { id: true, name: true, kind: true, eventId: true } },
  property: { select: { id: true, name: true } },
  quote: { select: { id: true, title: true } },
  createdBy: { select: { name: true, email: true } },
} as const;

/** The supplier in words. */
export const supplierOf = (service: { contractor: { name: string } | null; property: { name: string } | null; supplierName: string | null }) =>
  service.contractor?.name ?? service.property?.name ?? service.supplierName ?? null;

export const clientServiceRouter = createTRPCRouter({
  /** The request's services, oldest first. */
  list: protectedProcedure.input(z.object({ salesRequestId: z.string() })).query(({ ctx, input }) =>
    ctx.db.clientService.findMany({ where: { salesRequestId: input.salesRequestId }, orderBy: { createdAt: "asc" }, include }),
  ),

  /** The currency of the request's latest offer — the agreement's — for a service ticked for the agreement. */
  agreementCurrency: protectedProcedure.input(z.object({ salesRequestId: z.string() })).query(async ({ ctx, input }) => {
    const offer = await ctx.db.offer.findFirst({ where: { salesRequestId: input.salesRequestId, status: { not: "WITHDRAWN" } }, orderBy: { createdAt: "desc" }, select: { currency: true } });
    return offer?.currency ?? null;
  }),

  /** The proposal page's own text: its opening, notes for all its services, and whether the total shows (doc §4.15). */
  page: protectedProcedure.input(z.object({ salesRequestId: z.string() })).query(async ({ ctx, input }) => {
    const request = await ctx.db.salesRequest.findUniqueOrThrow({ where: { id: input.salesRequestId }, select: { servicesIntroTitle: true, servicesIntro: true, servicesNotes: true, servicesHideTotal: true, servicesShareToken: true } });
    return { introTitle: request.servicesIntroTitle, intro: request.servicesIntro, notes: notesOf(request.servicesNotes), hideTotal: request.servicesHideTotal, shareToken: request.servicesShareToken };
  }),

  savePage: protectedProcedure
    .input(
      z.object({
        salesRequestId: z.string(),
        introTitle: z.string().trim().max(200).nullish(),
        intro: z.string().trim().max(4000).nullish(),
        notes: z.array(z.object({ heading: z.string().trim().max(120), points: z.array(z.string().trim().max(600)).max(30) })).max(12).optional(),
        hideTotal: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const notes = input.notes === undefined ? undefined : notesOf(input.notes);
      await ctx.db.salesRequest.update({
        where: { id: input.salesRequestId },
        data: {
          ...(input.introTitle !== undefined ? { servicesIntroTitle: input.introTitle || null } : {}),
          ...(input.intro !== undefined ? { servicesIntro: input.intro || null } : {}),
          ...(notes !== undefined ? { servicesNotes: notes.length ? notes : Prisma.DbNull } : {}),
          ...(input.hideTotal !== undefined ? { servicesHideTotal: input.hideTotal } : {}),
        },
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: input.salesRequestId, summary: "Services proposal page: opening, notes or total changed" });
    }),

  /** Today's rate from one currency to another (ECB, doc §4.5) — what a service is priced at unless changed. */
  rate: protectedProcedure.input(z.object({ from: z.string(), to: z.string() })).query(async ({ input }) => {
    const rates = await usdRates();
    const from = rates?.perUsd[input.from];
    const to = rates?.perUsd[input.to];
    return from && to ? { rate: to / from, date: rates!.date } : null;
  }),

  /** What a service can be supplied by: the event's contractors with their quotes, and the event's properties. */
  suppliers: protectedProcedure.input(z.object({ salesRequestId: z.string() })).query(async ({ ctx, input }) => {
    const request = await ctx.db.salesRequest.findUniqueOrThrow({ where: { id: input.salesRequestId }, select: { eventId: true } });
    if (!request.eventId) return { contractors: [], properties: [] };
    const [contractors, entries] = await Promise.all([
      ctx.db.contractor.findMany({
        where: { eventId: request.eventId },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          kind: true,
          quotes: {
            where: { status: { not: "DECLINED" } },
            orderBy: { createdAt: "desc" },
            select: { id: true, title: true, currency: true, amountCents: true, lines: { orderBy: { position: "asc" }, select: { description: true, unit: true, quantity: true, unitPriceCents: true } } },
          },
        },
      }),
      ctx.db.scoutingEntry.findMany({ where: { eventId: request.eventId }, select: { property: { select: { id: true, name: true } } }, orderBy: { property: { name: "asc" } } }),
    ]);
    return { contractors, properties: entries.map((entry) => entry.property) };
  }),

  save: protectedProcedure.input(serviceInput).mutation(async ({ ctx, input }) => {
    // Two currencies need the rate between them; the client paying the supplier pays in one.
    const twoCurrencies = input.payment === "THROUGH_US" && Boolean(input.supplierCurrency) && input.supplierCurrency !== input.currency;
    if (twoCurrencies && !CURRENCIES.includes(input.supplierCurrency!)) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose the supplier's currency." });
    if (twoCurrencies && !input.exchangeRate) throw new TRPCError({ code: "BAD_REQUEST", message: `Give the rate from ${input.supplierCurrency} to ${input.currency}.` });
    const suppliers = [input.contractorId, input.propertyId, input.supplierName].filter(Boolean).length;
    if (suppliers > 1) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose one supplier." });
    // Paid to the supplier directly, the client pays the supplier's price: there is no margin.
    const lines = input.lines.map((line, position) => ({ ...line, unit: line.unit || null, priceCents: input.payment === "DIRECT" ? line.costCents : line.priceCents, position }));
    const data = {
      title: input.title,
      payment: input.payment,
      contractorId: input.contractorId ?? null,
      propertyId: input.propertyId ?? null,
      supplierName: input.supplierName || null,
      quoteId: input.contractorId ? (input.quoteId ?? null) : null,
      currency: input.currency,
      supplierCurrency: twoCurrencies ? input.supplierCurrency! : null,
      exchangeRate: twoCurrencies ? input.exchangeRate! : null,
      // Only what we sell can be in the client's agreement with us.
      inAgreement: input.payment === "THROUGH_US" && input.inAgreement,
      choice: input.choice || null,
      section: input.section || null,
      description: input.description || null,
      notes: input.notes || null,
    };
    const service = await ctx.db.$transaction(async (tx) => {
      if (input.id) {
        const was = await tx.clientService.findUniqueOrThrow({ where: { id: input.id }, select: { salesRequestId: true } });
        if (was.salesRequestId !== input.salesRequestId) throw new TRPCError({ code: "BAD_REQUEST", message: "That service is on another request." });
        await tx.clientServiceLine.deleteMany({ where: { serviceId: input.id } });
        return tx.clientService.update({ where: { id: input.id }, data: { ...data, lines: { create: lines } }, include: { lines: true } });
      }
      return tx.clientService.create({ data: { ...data, salesRequestId: input.salesRequestId, createdById: ctx.session.user.id, lines: { create: lines } }, include: { lines: true } });
    });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: input.salesRequestId, summary: `Service ${input.id ? "changed" : "added"}: ${input.title}` });
    return service;
  }),

  setStatus: protectedProcedure.input(z.object({ id: z.string(), status: z.enum(["DRAFT", "PROPOSED", "ACCEPTED", "DECLINED"]) })).mutation(async ({ ctx, input }) => {
    const service = await ctx.db.$transaction(async (tx) => {
      const updated = await tx.clientService.update({ where: { id: input.id }, data: { status: input.status } });
      // The client chose this option: the others in its choice are declined (doc §4.15).
      if (input.status === "ACCEPTED" && updated.choice) {
        const others = await tx.clientService.findMany({ where: { salesRequestId: updated.salesRequestId, choice: updated.choice, id: { not: updated.id }, status: { not: "DECLINED" } }, select: { id: true, title: true } });
        if (others.length) {
          await tx.clientService.updateMany({ where: { id: { in: others.map((one) => one.id) } }, data: { status: "DECLINED" } });
          await logAudit(tx, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: updated.salesRequestId, summary: `${updated.choice}: chose ${updated.title} — declined ${others.map((one) => one.title).join(", ")}` });
        }
      }
      return updated;
    });
    const words = { DRAFT: "back to draft", PROPOSED: "proposed to the client", ACCEPTED: "accepted by the client", DECLINED: "declined by the client" }[input.status];
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: service.salesRequestId, summary: `Service ${words}: ${service.title}` });
    return service;
  }),

  remove: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const service = await ctx.db.clientService.delete({ where: { id: input.id } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: service.salesRequestId, summary: `Service removed: ${service.title}` });
  }),

  /**
   * The proposal for the client: the services proposed or accepted, at the client's prices —
   * never what a supplier charges us or our margin, except where the client pays the supplier.
   */
  proposal: protectedProcedure.input(z.object({ salesRequestId: z.string(), ids: z.array(z.string()).optional() })).query(({ ctx, input }) => proposalOf(ctx.db, input.salesRequestId, input.ids)),

  /** The client's link to the services proposal: made once, kept until turned off (doc §4.15). */
  share: protectedProcedure.input(z.object({ salesRequestId: z.string() })).mutation(async ({ ctx, input }) => {
    const request = await ctx.db.salesRequest.findUniqueOrThrow({ where: { id: input.salesRequestId }, select: { servicesShareToken: true } });
    if (request.servicesShareToken) return { token: request.servicesShareToken };
    const token = randomBytes(24).toString("base64url");
    await ctx.db.salesRequest.update({ where: { id: input.salesRequestId }, data: { servicesShareToken: token } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: input.salesRequestId, summary: "Client link to the services proposal made" });
    return { token };
  }),

  unshare: protectedProcedure.input(z.object({ salesRequestId: z.string() })).mutation(async ({ ctx, input }) => {
    await ctx.db.salesRequest.update({ where: { id: input.salesRequestId }, data: { servicesShareToken: null } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: input.salesRequestId, summary: "Client link to the services proposal turned off" });
  }),

  /** The services proposal opened by the client from its link — no sign-in; proposed and accepted services only. */
  shared: publicProcedure.input(z.object({ token: z.string().min(20).max(100) })).query(async ({ ctx, input }) => {
    const request = await ctx.db.salesRequest.findUnique({ where: { servicesShareToken: input.token }, select: { id: true } });
    if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "This proposal is not shared any more." });
    return proposalOf(ctx.db, request.id);
  }),
});

/**
 * The proposal for the client: the services proposed or accepted, at the client's prices —
 * never what a supplier charges us or our margin, except where the client pays the supplier.
 */
async function proposalOf(db: PrismaClient, salesRequestId: string, ids?: string[]) {
    const request = await db.salesRequest.findUniqueOrThrow({
      where: { id: salesRequestId },
      select: {
        id: true,
        client: { select: { name: true } },
        contact: { select: { name: true } },
        event: { select: { name: true } },
        servicesIntroTitle: true,
        servicesIntro: true,
        servicesNotes: true,
        servicesHideTotal: true,
      },
    });
    const services = await db.clientService.findMany({
      where: { salesRequestId: salesRequestId, ...(ids?.length ? { id: { in: ids } } : { status: { in: ["PROPOSED", "ACCEPTED"] } }) },
      orderBy: { createdAt: "asc" },
      include,
    });
    return {
      client: request.client.name,
      contact: request.contact?.name ?? null,
      event: request.event?.name ?? null,
      introTitle: request.servicesIntroTitle,
      intro: request.servicesIntro,
      notes: notesOf(request.servicesNotes),
      hideTotal: request.servicesHideTotal,
      services: services.map((service) => ({
        id: service.id,
        title: service.title,
        description: service.description,
        payment: service.payment,
        currency: service.currency,
        choice: service.choice,
        section: service.section,
        // Who to pay, when it is not us.
        supplier: service.payment === "DIRECT" ? supplierOf(service) : null,
        lines: service.lines.map((line) => ({ description: line.description, unit: line.unit, quantity: line.quantity, priceCents: line.priceCents })),
      })),
    };
}

