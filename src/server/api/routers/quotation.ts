import { CancellationKind, Cleaning, QuotationStatus, RateInclusion, TaxKind, type Prisma } from "generated/prisma";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { FILE_LINK_MESSAGE, isFileLink } from "~/lib/file-link";

import { quantityText, unitsOf } from "~/lib/charged-per";
import { parseDay, today } from "~/lib/dates";
import { percent } from "~/lib/finance";
import { formatDate, formatMoney } from "~/lib/format";
import { describeRateIncludes } from "~/lib/scouting";
import { taxesPerNight, taxName } from "~/lib/taxes";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { openStages } from "~/lib/sales";
import { logAudit } from "~/server/audit";
import { GET_RATE } from "~/server/get-rate";
import { HOTEL_CONTACT } from "~/server/hotel-contact";
import { notify } from "~/server/notify";
import { buyQuotedRooms, raiseRoomTypes, roomShortfall } from "~/server/quoted-rooms";
import { taskStatusLabels } from "~/lib/tasks";

/**
 * Quotations (doc §3.10): what a hotel offered for an event, kept apart from
 * what the hotel is. A hotel can send several — different periods, different
 * numbers of rooms, different groups — so each is a scenario of its own, made
 * of lines: rooms of one category, for one period, at one rate. Totals are
 * worked out when read; an accepted quotation becomes the supplier contract.
 */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Give the date");
const optionalDay = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "That date does not look right");
const blank = (value: string | undefined) => (value?.trim() ? value.trim() : null);
const toDay = (value: string | undefined) => (value ? parseDay(value) : null);

const lineInput = z.object({
  categoryId: z.string(),
  checkIn: day,
  checkOut: day,
  /** By the night, or by the day — a meeting room (doc §3.10). */
  per: z.enum(["NIGHT", "DAY"]).default("NIGHT"),
  rooms: z.number().int().min(1, "Each line needs at least one room").max(10_000),
  rateCents: z.number().int().min(0),
  occupancy: z.number().int().min(1).max(20).nullable(),
});

/** A payment as quoted: on signature, or on a date — a share of the total. */
export const paymentInput = z
  .object({
    onSignature: z.boolean(),
    dueOn: optionalDay,
    percentBasisPoints: z.number().int().min(1, "Each payment needs its percentage, like 20").max(10_000),
    /** It also takes all of the taxes — "30% + tax 100%" (doc §3.10). */
    plusTaxes: z.boolean().default(false),
  })
  .refine((payment) => payment.onSignature || payment.dueOn, "Each payment is due on signature or on a date — give the date");

/** A tax or fee on the rates: a % of the rate, or a fixed amount per room per night (doc §3.10). */
const taxInput = z
  .object({
    kind: z.nativeEnum(TaxKind),
    label: z.string().max(200),
    basisPoints: z.number().int().min(0).max(10_000).nullable(),
    amountCents: z.number().int().min(0).max(10_000_000).nullable(),
  })
  .refine((tax) => (tax.basisPoints === null) !== (tax.amountCents === null), "Each tax is a percentage or an amount per night — give one of them")
  .refine((tax) => tax.kind !== "OTHER" || tax.label.trim(), "Name the tax chosen as Other");

/** A cancellation cut-off as quoted: by this date, this share. */
export const cancellationInput = z.object({
  kind: z.nativeEnum(CancellationKind),
  /** Empty only for a term in words (2026-11-18). */
  cutoffOn: optionalDay,
  /** A number of rooms that may be cancelled by the cut-off, rather than a share. */
  rooms: z.number().int().min(1).max(100_000).nullable().default(null),
  roomType: z.string().max(200).default(""),
  percentBasisPoints: z.number().int().min(0).max(10_000).nullable(),
  feeBasisPoints: z.number().int().min(0).max(10_000).nullable(),
  remarks: z.string().max(500),
});

const quotationInput = z.object({
  name: z.string().trim().min(1, "Give the quotation a name — the group or scenario, like Austria House staff").max(300),
  receivedOn: optionalDay,
  validUntil: optionalDay,
  rooms: z.number().int().min(0).max(100_000).nullable(),
  currency: z.string().length(3),
  paymentTerms: z.string().max(5000),
  cancellationTerms: z.string().max(5000),
  rateIncludes: z.array(z.nativeEnum(RateInclusion)),
  rateIncludesOther: z.string().max(2000),
  cleaning: z.nativeEnum(Cleaning).nullable(),
  cleaningOther: z.string().max(500),
  taxes: z.array(taxInput).max(20).default([]),
  otherTaxes: z.string().max(2000),
  documentUrl: z
    .string()
    .trim()
    .max(2000)
    .refine(isFileLink, FILE_LINK_MESSAGE),
  notes: z.string().max(5000),
  /** The client's request it was quoted for, if one (doc §4.11). */
  salesRequestId: z.string().nullable().default(null),
  /** Whose agreement the contract will be on — the hotel's or ours; null while not known (doc §4.11). */
  agreementOn: z.enum(["HOTEL", "WE_LODGE"]).nullable().default(null),
  payments: z.array(paymentInput).max(20).default([]),
  cancellations: z.array(cancellationInput).max(20).default([]),
  lines: z.array(lineInput).min(1, "Add at least one line — rooms of a category, for a period, at a rate.").max(200),
});

const include = {
  lines: {
    orderBy: [{ position: "asc" }, { checkIn: "asc" }],
    include: { category: { select: { id: true, name: true, unitCount: true, kind: true } } },
  },
  payments: { orderBy: { position: "asc" } },
  cancellations: { orderBy: { position: "asc" } },
  taxes: { orderBy: { position: "asc" } },
  contract: { select: { id: true, name: true, eventId: true } },
  addedBy: { select: { name: true, email: true } },
  salesRequest: { select: { id: true, client: { select: { name: true } } } },
} satisfies Prisma.QuotationInclude;

type Loaded = Prisma.QuotationGetPayload<{ include: typeof include }>;

/**
 * What a quotation comes to, line by line and in all — worked out, never
 * stored. `totalCents` is the rooms; `taxCents` the taxes and fees on top,
 * line by line as the hotel works it out — none when the rates include taxes;
 * `payableCents` both (doc §3.10).
 */
function withTotals(quotation: Loaded) {
  const taxesIncluded = quotation.rateIncludes.includes("TAXES");
  const lines = quotation.lines.map((line) => {
    // Nights, or days for a line charged by the day (doc §3.10); the taxes go per unit alike.
    const nights = unitsOf(line);
    const roomNights = nights * line.rooms;
    const taxPerNightCents = taxesIncluded ? 0 : taxesPerNight(line.rateCents, quotation.taxes);
    return { ...line, nights, roomNights, totalCents: roomNights * line.rateCents, taxPerNightCents, taxCents: roomNights * taxPerNightCents };
  });
  const totalCents = lines.reduce((sum, line) => sum + line.totalCents, 0);
  const taxCents = lines.reduce((sum, line) => sum + line.taxCents, 0);
  const starts = lines.map((line) => line.checkIn.getTime());
  const ends = lines.map((line) => line.checkOut.getTime());
  return {
    ...quotation,
    taxesIncluded,
    lines,
    roomNights: lines.filter((line) => line.per !== "DAY").reduce((sum, line) => sum + line.roomNights, 0),
    roomDays: lines.filter((line) => line.per === "DAY").reduce((sum, line) => sum + line.roomNights, 0),
    /** Every line is charged by the day — "per day" in the headings. */
    allDays: lines.length > 0 && lines.every((line) => line.per === "DAY"),
    totalCents,
    taxCents,
    payableCents: totalCents + taxCents,
    /** Room types with fewer rooms on the system than the quote asks for — offered to update (doc §3.10). */
    shortfall: roomShortfall(quotation.lines),
    from: starts.length ? new Date(Math.min(...starts)) : null,
    to: ends.length ? new Date(Math.max(...ends)) : null,
  };
}

/** Once a quotation has become a contract, it stays accepted and on the board. */
/**
 * Buying a quotation's rooms writes every night of the stay — 630 for 30 rooms
 * over three weeks — so it gets the stock sheet's own time, not the default
 * five seconds, which the live database ran past on 2026-11-05.
 */
const BUYING = { timeout: 60_000, maxWait: 10_000 };

async function refuseOnceContracted(db: Prisma.TransactionClient, id: string, refuse: boolean) {
  if (!refuse) return;
  const quotation = await db.quotation.findUniqueOrThrow({ where: { id }, select: { contractId: true } });
  if (quotation.contractId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "This quotation has become a contract, so it stays accepted. Change the contract instead." });
  }
}

export const quotationRouter = createTRPCRouter({
  /**
   * The hotel's quoted rates for the chosen rooms (the owner 2026-12-09: "the same function on the
   * acquisition side", as the client's offered rates on the sales side) — every quotation on the
   * event but a declined one, the accepted first: the same room type first, then the hotel's others.
   */
  quotedRates: protectedProcedure
    .input(z.object({ eventId: z.string(), slotIds: z.array(z.string()).max(2000) }))
    .query(async ({ ctx, input }) => {
      const slots = await ctx.db.roomSlot.findMany({
        where: { id: { in: input.slotIds } },
        select: { categoryId: true, category: { select: { propertyId: true } } },
      });
      const categoryIds = new Set(slots.map((slot) => slot.categoryId));
      const propertyIds = [...new Set(slots.map((slot) => slot.category.propertyId))];
      if (!propertyIds.length) return [];
      const quotations = await ctx.db.quotation.findMany({
        where: { status: { not: "DECLINED" }, scoutingEntry: { eventId: input.eventId, propertyId: { in: propertyIds } } },
        orderBy: { createdAt: "desc" },
        select: {
          name: true,
          status: true,
          currency: true,
          receivedOn: true,
          createdAt: true,
          rateIncludes: true,
          taxes: true,
          lines: { orderBy: { position: "asc" }, select: { categoryId: true, rateCents: true, per: true, checkIn: true, checkOut: true, category: { select: { name: true } } } },
        },
      });
      // What we pay is the all-in: the rate with the taxes and fees the hotel adds on top (the owner, 2026-12-09).
      type Rate = { cents: number; rateCents: number; currency: string; room: string; sameRoom: boolean; from: string; accepted: boolean };
      const rates: Rate[] = [];
      for (const quotation of quotations) {
        const what = `${quotation.name} · ${formatDate(quotation.receivedOn ?? quotation.createdAt)}${quotation.status === "ACCEPTED" ? ", accepted" : ""}`;
        const onTop = quotation.rateIncludes.includes("TAXES") ? 0 : null;
        for (const line of quotation.lines) {
          rates.push({
            cents: line.rateCents + (onTop ?? taxesPerNight(line.rateCents, quotation.taxes)),
            rateCents: line.rateCents,
            currency: quotation.currency,
            room: `${line.category.name}${line.per === "DAY" ? " (per day)" : ""}`,
            sameRoom: categoryIds.has(line.categoryId),
            from: what,
            accepted: quotation.status === "ACCEPTED",
          });
        }
      }
      // One chip per rate, room type and quotation — a quotation lists a rate once per period.
      const seen = new Set<string>();
      return rates
        .filter((rate) => {
          const key = [rate.cents, rate.currency, rate.room, rate.from].join("|");
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .sort((a, b) => Number(b.sameRoom) - Number(a.sameRoom) || Number(b.accepted) - Number(a.accepted))
        .slice(0, 12);
    }),

  /** A hotel's quotations for an event, newest first, with their totals. */
  forEntry: protectedProcedure.input(z.object({ scoutingEntryId: z.string() })).query(async ({ ctx, input }) => {
    const quotations = await ctx.db.quotation.findMany({
      where: { scoutingEntryId: input.scoutingEntryId },
      orderBy: [{ createdAt: "desc" }],
      include,
    });
    return quotations.map(withTotals);
  }),

  /**
   * Who is interested in each of this hotel's room types at the event (the
   * owner, 2026-12-08, of a quotation shown as "General enquiry": "it would be
   * helpful to see who is interested in this or who it is associated to"):
   * clients with rooms sold, blocked or requested on the stock sheet, offered
   * in an offer, or shown on a rate card — each client once per room type, at
   * the furthest it has got.
   */
  interestFor: protectedProcedure.input(z.object({ scoutingEntryId: z.string() })).query(async ({ ctx, input }) => {
    const entry = await ctx.db.scoutingEntry.findUniqueOrThrow({
      where: { id: input.scoutingEntryId },
      select: { eventId: true, property: { select: { categories: { select: { id: true } } } } },
    });
    const categoryIds = entry.property.categories.map((category) => category.id);
    const eventId = entry.eventId;
    const [holds, requests, offerLines, cardLines] = await Promise.all([
      ctx.db.roomNight.groupBy({
        by: ["clientId", "salesState", "slotId"],
        where: { eventId, slot: { categoryId: { in: categoryIds } }, salesState: { in: ["SOLD", "BLOCKED"] }, clientId: { not: null } },
      }),
      ctx.db.roomNightRequest.findMany({
        where: { roomNight: { eventId, slot: { categoryId: { in: categoryIds } } } },
        distinct: ["clientId", "roomNightId"],
        select: { clientId: true, roomNight: { select: { slot: { select: { categoryId: true } } } } },
      }),
      ctx.db.offerLine.findMany({
        where: { categoryId: { in: categoryIds }, offer: { status: { not: "WITHDRAWN" }, salesRequest: { eventId } } },
        select: { categoryId: true, offer: { select: { status: true, salesRequest: { select: { clientId: true } } } } },
      }),
      ctx.db.rateCardLine.findMany({
        where: {
          categoryId: { in: categoryIds },
          rateCardProperty: { rateCard: { OR: [{ eventId }, { salesRequest: { eventId } }] } },
        },
        select: { categoryId: true, rateCardProperty: { select: { rateCard: { select: { clientId: true, salesRequest: { select: { clientId: true } } } } } } },
      }),
    ]);
    const slots = await ctx.db.roomSlot.findMany({ where: { id: { in: holds.map((hold) => hold.slotId) } }, select: { id: true, categoryId: true } });
    const categoryOf = new Map(slots.map((slot) => [slot.id, slot.categoryId]));
    // The furthest a client has got, strongest first.
    const steps = ["Sold", "Blocked", "Signed", "Offered", "Requested", "On a rate card"] as const;
    type Step = (typeof steps)[number];
    const found = new Map<string, Map<string, Step>>();
    const note = (categoryId: string | null | undefined, clientId: string | null | undefined, step: Step) => {
      if (!categoryId || !clientId) return;
      const byClient = found.get(categoryId) ?? new Map<string, Step>();
      const was = byClient.get(clientId);
      if (!was || steps.indexOf(step) < steps.indexOf(was)) byClient.set(clientId, step);
      found.set(categoryId, byClient);
    };
    for (const hold of holds) note(categoryOf.get(hold.slotId), hold.clientId, hold.salesState === "SOLD" ? "Sold" : "Blocked");
    for (const request of requests) note(request.roomNight.slot.categoryId, request.clientId, "Requested");
    for (const line of offerLines) note(line.categoryId, line.offer.salesRequest.clientId, line.offer.status === "OPEN" ? "Offered" : "Signed");
    for (const line of cardLines) {
      const card = line.rateCardProperty.rateCard;
      note(line.categoryId, card.clientId ?? card.salesRequest?.clientId, "On a rate card");
    }
    const clientIds = [...new Set([...found.values()].flatMap((byClient) => [...byClient.keys()]))];
    const clients = await ctx.db.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true, shortName: true } });
    const nameOf = new Map(clients.map((client) => [client.id, client.shortName ?? client.name]));
    return Object.fromEntries(
      [...found].map(([categoryId, byClient]) => [
        categoryId,
        [...byClient]
          .map(([clientId, step]) => ({ clientId, name: nameOf.get(clientId) ?? "A client", step }))
          .sort((a, b) => steps.indexOf(a.step) - steps.indexOf(b.step) || a.name.localeCompare(b.name)),
      ]),
    ) as Record<string, { clientId: string; name: string; step: Step }[]>;
  }),

  /**
   * The client requests a quotation on this hotel can be for: the open ones on
   * its event. The one its open hotel contact task is about comes first, as
   * the likely one (doc §4.11).
   */
  requestsFor: protectedProcedure.input(z.object({ scoutingEntryId: z.string() })).query(async ({ ctx, input }) => {
    const entry = await ctx.db.scoutingEntry.findUniqueOrThrow({ where: { id: input.scoutingEntryId }, select: { eventId: true, propertyId: true } });
    const [requests, task] = await Promise.all([
      ctx.db.salesRequest.findMany({
        where: { eventId: entry.eventId, stage: { in: openStages } },
        orderBy: { createdAt: "desc" },
        select: { id: true, client: { select: { name: true } }, description: true },
      }),
      ctx.db.task.findFirst({
        where: { propertyId: entry.propertyId, eventId: entry.eventId, salesRequestId: { not: null }, status: { not: "DONE" }, type: { name: HOTEL_CONTACT } },
        orderBy: { createdAt: "desc" },
        select: { salesRequestId: true },
      }),
    ]);
    return { requests: requests.map((request) => ({ id: request.id, name: request.client.name, description: request.description })), likely: task?.salesRequestId ?? null };
  }),

  /** The quotations hotels sent for one client request, newest first (doc §4.11) — on its sourcing task and its page. */
  forRequest: protectedProcedure.input(z.object({ salesRequestId: z.string() })).query(async ({ ctx, input }) => {
    const quotations = await ctx.db.quotation.findMany({
      where: { salesRequestId: input.salesRequestId },
      orderBy: [{ createdAt: "desc" }],
      include: { ...include, scoutingEntry: { select: { eventId: true, property: { select: { id: true, name: true } } } } },
    });
    return quotations.map((quotation) => ({
      ...withTotals(quotation),
      property: quotation.scoutingEntry.property,
      eventId: quotation.scoutingEntry.eventId,
      lowestRateCents: quotation.lines.length ? Math.min(...quotation.lines.map((line) => line.rateCents)) : null,
    }));
  }),

  /** What the quotation form needs outside the property's page: its room categories and the event's dates (doc §4.11). */
  formContext: protectedProcedure.input(z.object({ scoutingEntryId: z.string() })).query(async ({ ctx, input }) => {
    const entry = await ctx.db.scoutingEntry.findUniqueOrThrow({
      where: { id: input.scoutingEntryId },
      select: {
        event: { select: { id: true, name: true, startDate: true, endDate: true, currency: true } },
        property: {
          select: {
            id: true,
            name: true,
            categories: {
              orderBy: { sortOrder: "asc" },
              select: {
                id: true,
                name: true,
                // What a new quotation starts from (doc §3.10, 2026-11-06): its rooms, and its rate on this event.
                unitCount: true,
                capacity: true,
                categoryContracts: {
                  where: { scoutingEntryId: input.scoutingEntryId },
                  select: { ratePerNightCents: true, rateCurrency: true, rateIncludes: true, rateIncludesOther: true, cleaning: true, cleaningOther: true, totBasisPoints: true, otherTaxes: true },
                },
              },
            },
          },
        },
      },
    });
    return entry;
  }),

  /** Add a quotation, or change one — its lines are replaced by the ones given. */
  save: protectedProcedure
    .input(z.object({ scoutingEntryId: z.string(), id: z.string().optional(), quotation: quotationInput }))
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const entry = await tx.scoutingEntry.findUniqueOrThrow({
          where: { id: input.scoutingEntryId },
          select: { propertyId: true, eventId: true, property: { select: { name: true, categories: { select: { id: true } } } } },
        });
        if (input.quotation.salesRequestId) {
          const request = await tx.salesRequest.findUnique({ where: { id: input.quotation.salesRequestId }, select: { eventId: true } });
          if (request?.eventId !== entry.eventId) throw new TRPCError({ code: "BAD_REQUEST", message: "That sales request is not for this event." });
        }
        const own = new Set(entry.property.categories.map((category) => category.id));
        const { lines, payments, cancellations, taxes, ...fields } = input.quotation;
        for (const line of lines) {
          if (!own.has(line.categoryId)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Every line must be one of this hotel's own room categories." });
          }
          if (line.per === "DAY" ? line.checkOut < line.checkIn : line.checkOut <= line.checkIn) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: line.per === "DAY" ? "Each line's last day must be on or after its first day." : "Each line's check-out must be after its check-in.",
            });
          }
        }
        const data = {
          name: fields.name,
          receivedOn: toDay(fields.receivedOn),
          validUntil: toDay(fields.validUntil),
          rooms: fields.rooms,
          currency: fields.currency,
          paymentTerms: blank(fields.paymentTerms),
          cancellationTerms: blank(fields.cancellationTerms),
          rateIncludes: [...new Set(fields.rateIncludes)],
          rateIncludesOther: blank(fields.rateIncludesOther),
          cleaning: fields.cleaning,
          cleaningOther: fields.cleaning === "OTHER" ? blank(fields.cleaningOther) : null,
          otherTaxes: blank(fields.otherTaxes),
          documentUrl: blank(fields.documentUrl),
          notes: blank(fields.notes),
          salesRequestId: fields.salesRequestId,
          agreementOn: fields.agreementOn,
        };
        const before = input.id ? await tx.quotation.findUnique({ where: { id: input.id }, select: { scoutingEntryId: true, salesRequestId: true } }) : null;
        if (input.id && before?.scoutingEntryId !== input.scoutingEntryId) {
          throw new TRPCError({ code: "NOT_FOUND", message: "That quotation is not this hotel's." });
        }
        const saved = input.id
          ? await tx.quotation.update({ where: { id: input.id }, data })
          : await tx.quotation.create({ data: { ...data, scoutingEntryId: input.scoutingEntryId, addedById: ctx.session.user.id } });
        // Their quote is in: the hotel's contact task, if not yet started, is now in progress (doc §4.11).
        if (!input.id) {
          const started = await tx.task.findMany({
            where: { propertyId: entry.propertyId, eventId: entry.eventId, status: { in: ["BACKLOG", "TODO"] }, type: { name: HOTEL_CONTACT } },
            select: { id: true, title: true, status: true, requestedById: true, assignees: { select: { id: true } } },
          });
          for (const task of started) {
            await tx.task.update({ where: { id: task.id }, data: { status: "IN_PROGRESS" } });
            await logAudit(tx, {
              actorId: ctx.session.user.id,
              entity: "Task",
              entityId: task.id,
              summary: `In progress — their quote came in: ${fields.name}`,
              changes: `Status: ${taskStatusLabels[task.status]} → ${taskStatusLabels.IN_PROGRESS}`,
            });
            await notify(tx, {
              to: [task.requestedById, ...task.assignees.map((person) => person.id)],
              actorId: ctx.session.user.id,
              kind: "TASK_STATUS",
              title: `"${task.title}" is in progress — the hotel's quote came in`,
              link: `/tasks/${task.id}`,
              taskId: task.id,
            });
          }
        }
        // Their price is in: the get rate task for it is done (doc §4.11, 2026-10-18).
        if (!input.id) {
          const asked = await tx.task.findMany({
            where: {
              propertyId: entry.propertyId,
              eventId: entry.eventId,
              status: { not: "DONE" },
              type: { name: GET_RATE },
              ...(fields.salesRequestId && { OR: [{ salesRequestId: fields.salesRequestId }, { salesRequestId: null }] }),
            },
            select: { id: true, title: true, requestedById: true, assignees: { select: { id: true } } },
          });
          for (const task of asked) {
            await tx.task.update({ where: { id: task.id }, data: { status: "DONE", doneAt: new Date() } });
            await logAudit(tx, { actorId: ctx.session.user.id, entity: "Task", entityId: task.id, summary: `Done — their rate came in: ${fields.name}` });
            await notify(tx, {
              to: [task.requestedById, ...task.assignees.map((person) => person.id)],
              actorId: ctx.session.user.id,
              kind: "TASK_STATUS",
              title: `"${task.title}" is done — the hotel's rate came in`,
              link: `/tasks/${task.id}`,
              taskId: task.id,
            });
          }
        }
        // Its payments and cut-offs, like its lines, are replaced as a whole.
        await tx.quotationPayment.deleteMany({ where: { quotationId: saved.id } });
        await tx.quotationPayment.createMany({
          data: payments.map((payment, position) => ({
            quotationId: saved.id,
            onSignature: payment.onSignature,
            dueOn: payment.onSignature ? null : toDay(payment.dueOn),
            percentBasisPoints: payment.percentBasisPoints,
            plusTaxes: payment.plusTaxes,
            position,
          })),
        });
        await tx.quotationCancellation.deleteMany({ where: { quotationId: saved.id } });
        await tx.quotationCancellation.createMany({
          data: cancellations.map((cut, position) => ({
            quotationId: saved.id,
            kind: cut.kind,
            cutoffOn: toDay(cut.cutoffOn),
            percentBasisPoints: cut.percentBasisPoints,
            feeBasisPoints: cut.feeBasisPoints,
            rooms: cut.rooms,
            roomType: cut.rooms !== null ? blank(cut.roomType) : null,
            remarks: blank(cut.remarks),
            position,
          })),
        });
        // Its taxes and fees too — none kept when the rates include taxes (doc §3.10).
        await tx.quotationTax.deleteMany({ where: { quotationId: saved.id } });
        await tx.quotationTax.createMany({
          data: (fields.rateIncludes.includes("TAXES") ? [] : taxes).map((tax, position) => ({
            quotationId: saved.id,
            kind: tax.kind,
            label: blank(tax.label),
            basisPoints: tax.basisPoints,
            amountCents: tax.amountCents,
            position,
          })),
        });
        // The lines are the quotation's own rows: replaced as a whole.
        await tx.quotationLine.deleteMany({ where: { quotationId: saved.id } });
        await tx.quotationLine.createMany({
          data: lines.map((line, position) => ({
            quotationId: saved.id,
            categoryId: line.categoryId,
            checkIn: parseDay(line.checkIn),
            checkOut: parseDay(line.checkOut),
            per: line.per,
            rooms: line.rooms,
            rateCents: line.rateCents,
            occupancy: line.occupancy,
            position,
          })),
        });
        const full = withTotals(await tx.quotation.findUniqueOrThrow({ where: { id: saved.id }, include }));
        // On the request's history too, once tied to it (doc §4.11).
        if (fields.salesRequestId && fields.salesRequestId !== before?.salesRequestId) {
          await logAudit(tx, {
            actorId: ctx.session.user.id,
            entity: "SalesRequest",
            entityId: fields.salesRequestId,
            summary: `Quotation from ${entry.property.name}: ${full.name}`,
            changes: `${quantityText(full.roomNights, full.roomDays)} · ${formatMoney(full.totalCents, full.currency)}`,
          });
        }
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "ScoutingEntry",
          entityId: input.scoutingEntryId,
          summary: `${input.id ? "Quotation updated" : "Quotation added"}: ${full.name}`,
          changes: `${quantityText(full.roomNights, full.roomDays)} · ${formatMoney(full.totalCents, full.currency)}${
            full.from && full.to ? ` · ${formatDate(full.from)} – ${formatDate(full.to)}` : ""
          }`,
        });
        return full;
      }),
    ),

  /** Accept a quotation, decline it, or put it back to received. */
  setStatus: protectedProcedure
    .input(z.object({ id: z.string(), status: z.nativeEnum(QuotationStatus) }))
    .mutation(async ({ ctx, input }) => {
      await refuseOnceContracted(ctx.db, input.id, input.status !== "ACCEPTED");
      const saved = await ctx.db.quotation.update({ where: { id: input.id }, data: { status: input.status } });
      await logAudit(ctx.db, {
        actorId: ctx.session.user.id,
        entity: "ScoutingEntry",
        entityId: saved.scoutingEntryId,
        summary: `Quotation ${input.status === "ACCEPTED" ? "accepted" : input.status === "DECLINED" ? "declined" : "back to received"}: ${saved.name}`,
      });
      return saved;
    }),

  remove: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    await refuseOnceContracted(ctx.db, input.id, true);
    const removed = await ctx.db.quotation.delete({ where: { id: input.id } });
    await logAudit(ctx.db, {
      actorId: ctx.session.user.id,
      entity: "ScoutingEntry",
      entityId: removed.scoutingEntryId,
      summary: `Quotation removed: ${removed.name}`,
    });
  }),

  /**
   * Turn an accepted quotation into the supplier contract (doc §7.1): for this
   * hotel and event, worth the quotation's total, with its PDF link and its
   * terms carried over as notes until they are entered as payments and
   * cut-offs. The quotation is marked accepted and points at its contract.
   */
  /** Whose agreement the hotel's contract will be on — theirs or ours; null while not known (doc §4.11). */
  setAgreementOn: protectedProcedure
    .input(z.object({ id: z.string(), agreementOn: z.enum(["HOTEL", "WE_LODGE"]).nullable() }))
    .mutation(async ({ ctx, input }) => {
      const quotation = await ctx.db.quotation.update({ where: { id: input.id }, data: { agreementOn: input.agreementOn }, select: { scoutingEntryId: true, name: true } });
      await logAudit(ctx.db, {
        actorId: ctx.session.user.id,
        entity: "ScoutingEntry",
        entityId: quotation.scoutingEntryId,
        summary: `${quotation.name}: contract on ${input.agreementOn === "HOTEL" ? "the hotel's agreement" : input.agreementOn === "WE_LODGE" ? "our agreement" : "— not known yet"}`,
      });
    }),

  makeContract: protectedProcedure.input(z.object({ id: z.string(), raiseRoomTypes: z.boolean().default(false) })).mutation(({ ctx, input }) =>
    ctx.db.$transaction(async (tx) => {
      // Approved with the accept: room types loaded short take the quote's numbers first (doc §3.10).
      if (input.raiseRoomTypes) await raiseRoomTypes(tx, ctx.session.user.id, input.id);
      const quotation = withTotals(await tx.quotation.findUniqueOrThrow({ where: { id: input.id }, include }));
      if (quotation.contract) return quotation.contract;
      const entry = await tx.scoutingEntry.findUniqueOrThrow({
        where: { id: quotation.scoutingEntryId },
        select: { eventId: true, propertyId: true, accountManagerId: true, property: { select: { name: true } } },
      });
      const terms = [
        `From the quotation "${quotation.name}"${quotation.receivedOn ? ` received ${formatDate(quotation.receivedOn)}` : ""}.`,
        quotation.paymentTerms ? `Payment terms as quoted: ${quotation.paymentTerms}` : null,
        quotation.cancellationTerms ? `Cancellation terms as quoted: ${quotation.cancellationTerms}` : null,
        (() => {
          const includes = describeRateIncludes(quotation.rateIncludes, quotation.rateIncludesOther, quotation.cleaning, quotation.cleaningOther);
          return includes ? `Rates include: ${includes}` : null;
        })(),
        quotation.taxes.length
          ? `Taxes and fees on top: ${quotation.taxes
              .map((tax) => `${taxName(tax)} ${tax.basisPoints !== null ? percent(tax.basisPoints) : `${formatMoney(tax.amountCents!, quotation.currency)} per room per night`}`)
              .join(" · ")}`
          : null,
        quotation.otherTaxes ? `Other taxes: ${quotation.otherTaxes}` : null,
        // Cancellation terms in words with no date have no cut-off on the contract: kept here (2026-11-18).
        ...quotation.cancellations.filter((cut) => !cut.cutoffOn && cut.remarks).map((cut) => `Cancellation: ${cut.remarks}`),
      ]
        .filter(Boolean)
        .join("\n\n");
      const contract = await tx.contract.create({
        data: {
          party: "SUPPLIER",
          name: `${entry.property.name} — ${quotation.name}`,
          eventId: entry.eventId,
          propertyId: entry.propertyId,
          totalCents: quotation.totalCents,
          // The taxes on top (doc §7.1): payments stay shares of the rooms, one may take all the taxes.
          taxCents: quotation.taxCents || null,
          currency: quotation.currency,
          documentUrl: quotation.documentUrl,
          // Tied to the client's request it was quoted for (doc §4.11): client and hotel contracts side by side.
          salesRequestId: quotation.salesRequestId,
          notes: terms,
          ownerId: entry.accountManagerId ?? ctx.session.user.id,
        },
        select: { id: true, name: true, eventId: true },
      });
      // Its payments and cut-offs become the contract's own (doc §7.1): a payment on signature falls due today.
      await tx.contractPayment.createMany({
        data: quotation.payments.map((payment, index) => ({
          contractId: contract.id,
          description: `${payment.onSignature ? "On signature" : `Payment ${index + 1}`}${payment.plusTaxes ? " + all taxes" : ""}`,
          dueOn: payment.onSignature ? today() : payment.dueOn!,
          percentBasisPoints: payment.percentBasisPoints,
          plusTaxes: payment.plusTaxes,
        })),
      });
      await tx.contractCancellation.createMany({
        data: quotation.cancellations
          .filter((cut) => cut.cutoffOn)
          .map((cut) => ({
            contractId: contract.id,
            kind: cut.kind,
            cutoffOn: cut.cutoffOn!,
            percentBasisPoints: cut.percentBasisPoints,
            feeBasisPoints: cut.feeBasisPoints,
            appliesTo: cut.rooms !== null ? `${cut.rooms} ${cut.rooms === 1 ? "room" : "rooms"}` : null,
            roomType: cut.roomType,
            remarks: cut.remarks,
          })),
      });
      await tx.quotation.update({ where: { id: quotation.id }, data: { status: "ACCEPTED", contractId: contract.id } });
      await logAudit(tx, { actorId: ctx.session.user.id, entity: "Contract", entityId: contract.id, summary: `Contract made from the quotation "${quotation.name}"` });
      await logAudit(tx, {
        actorId: ctx.session.user.id,
        entity: "ScoutingEntry",
        entityId: quotation.scoutingEntryId,
        summary: `Quotation accepted and made into a contract: ${quotation.name}`,
      });
      // Accepted is bought (the owner, 2026-11-05): its rooms go on the stock sheet under the new contract.
      const { bought } = await buyQuotedRooms(tx, ctx.session.user.id, quotation.id);
      if (bought) await logAudit(tx, { actorId: ctx.session.user.id, entity: "Contract", entityId: contract.id, summary: `${bought} room-nights bought from the quotation` });
      return contract;
    }, BUYING),
  ),

  /**
   * Buy an accepted quotation's rooms on the stock sheet, under its contract —
   * for one accepted before accepting bought them, or tied to a contract made
   * by hand. Doing it again buys nothing more (doc §3.10).
   */
  /**
   * Update the hotel's room types to what a quotation asks for (doc §3.10):
   * each one with fewer rooms on the system than the quote's busiest night is
   * raised to it. Asked first on the quotation; recorded on the property.
   */
  raiseRoomTypes: protectedProcedure.input(z.object({ id: z.string() })).mutation(({ ctx, input }) =>
    ctx.db.$transaction((tx) => raiseRoomTypes(tx, ctx.session.user.id, input.id)),
  ),

  buyRooms: protectedProcedure.input(z.object({ id: z.string(), raiseRoomTypes: z.boolean().default(false) })).mutation(({ ctx, input }) =>
    ctx.db.$transaction(async (tx) => {
      if (input.raiseRoomTypes) await raiseRoomTypes(tx, ctx.session.user.id, input.id);
      const { bought } = await buyQuotedRooms(tx, ctx.session.user.id, input.id);
      const quotation = await tx.quotation.findUniqueOrThrow({ where: { id: input.id }, select: { name: true, scoutingEntryId: true } });
      if (bought) {
        await logAudit(tx, { actorId: ctx.session.user.id, entity: "ScoutingEntry", entityId: quotation.scoutingEntryId, summary: `${bought} room-nights bought from the quotation "${quotation.name}"` });
      }
      return { bought };
    }, BUYING),
  ),
});
