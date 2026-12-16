import { CancellationCount, CancellationKind, ContractParty, PaymentStatus, type Prisma } from "generated/prisma";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { FILE_LINK_MESSAGE, isFileLink } from "~/lib/file-link";

import { addDays, parseDay, today } from "~/lib/dates";
import { formatDate, formatMoney } from "~/lib/format";
import { cancellableAmount, coveredIds, cancellationKindLabels, type HeldNight, isSettled, missingTerms, paymentAmount, paymentStatusLabels, percent, reminderWords } from "~/lib/finance";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { moveStage } from "~/server/api/routers/sales";
import { diffFields, logAudit } from "~/server/audit";
import { lockContractRates } from "~/server/locked-rates";
import { paymentsDueWhere } from "~/server/payments-due";
import { agreementCheck, heldUnderContracts } from "~/server/contract-held";
import { readSignedTerms } from "~/server/signed-terms";
import { paymentsUntouched, signedTermsSchema, termDifferences } from "~/lib/signed-terms";
import { contractorWhat } from "~/lib/contractors";

/**
 * Contracts, their payments and their cancellation deadlines (doc §7.1): what
 * we signed with each supplier and each client, what falls due when, and what
 * may be given back by when. Every amount is a share of the contract's total,
 * worked out when read.
 */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Give the date");
const optionalDay = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "That date does not look right");
const text = z.string().max(5000);
const link = z
  .string()
  .trim()
  .max(2000)
  .refine(isFileLink, FILE_LINK_MESSAGE);
const blank = (value: string | undefined) => (value?.trim() ? value.trim() : null);
const toDay = (value: string | undefined) => (value ? parseDay(value) : null);
const share = z.number().int().min(0).max(10_000).nullable();

const person = { select: { id: true, name: true, email: true, image: true } } as const;
const contractInclude = {
  event: { select: { id: true, name: true } },
  property: { select: { id: true, name: true } },
  /** The provider's other properties it also covers, sharing its payments and deadlines (doc §7.1). */
  alsoCovers: { select: { id: true, name: true }, orderBy: { name: "asc" } },
  client: { select: { id: true, name: true, shortName: true } },
  /** A furniture, cleaning… company, on a supplier contract not with a hotel (doc §3.11). */
  contractor: { select: { id: true, name: true } },
  salesRequest: { select: { id: true, stage: true } },
  /** Requests for more rooms or changes under it (doc §4.11). */
  addenda: { select: { id: true, stage: true, waitingOn: true, createdAt: true }, orderBy: { createdAt: "asc" } },
  owner: person,
  _count: { select: { payments: true, cancellations: true, acquisitionNights: true, salesNights: true } },
  /** Enough of each payment to tell whether they add up to the total (2026-12-16). */
  payments: { select: { percentBasisPoints: true, amountCents: true, plusTaxes: true, deposit: true } },
} satisfies Prisma.ContractInclude;

/**
 * The provider's other properties a supplier contract may also cover: every one given must
 * share the contract's property's provider (doc §7.1). Returns them, its own left out.
 */
async function checkAlsoCovers(tx: Prisma.TransactionClient, propertyId: string | null, ids: string[]) {
  const wanted = [...new Set(ids)].filter((id) => id !== propertyId);
  if (wanted.length === 0) return [];
  if (!propertyId) throw new TRPCError({ code: "BAD_REQUEST", message: "Only a contract with a hotel or landlord can cover more properties." });
  const main = await tx.property.findUnique({ where: { id: propertyId }, select: { providerId: true } });
  if (!main?.providerId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "This property has no provider, so the contract cannot cover others. Set its provider first." });
  }
  const others = await tx.property.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true, providerId: true } });
  const stranger = others.find((other) => other.providerId !== main.providerId);
  if (others.length !== wanted.length || stranger) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Nothing was changed. ${stranger?.name ?? "A property"} is not with the same provider.` });
  }
  return others;
}

/** Who the contract is with, as a person reads it. */
const counterparty = (contract: { property: { name: string } | null; alsoCovers?: { name: string }[]; client: { name: string } | null; contractor?: { name: string } | null }) =>
  // A contract covering several of a provider's properties names them all (the team, 2026-12-16).
  contract.property ? [contract.property.name, ...(contract.alsoCovers ?? []).map((property) => property.name)].join(" + ") : (contract.contractor?.name ?? contract.client?.name ?? "—");

/**
 * A new contract remembers how the client (or hotel, or contractor) wanted
 * invoices last time: the instructions of their latest contract that has any —
 * for a client with none yet, where their contracting details say invoices go.
 */
async function earlierInstructions(tx: Prisma.TransactionClient, input: { party: ContractParty; clientId?: string; propertyId?: string; contractorId?: string }) {
  const whose =
    input.party === "CLIENT" ? (input.clientId ? { clientId: input.clientId } : null) : input.propertyId ? { propertyId: input.propertyId } : input.contractorId ? { contractorId: input.contractorId } : null;
  if (!whose) return null;
  const last = await tx.contract.findFirst({ where: { ...whose, party: input.party, paymentInstructions: { not: null } }, orderBy: { createdAt: "desc" }, select: { paymentInstructions: true } });
  if (last?.paymentInstructions) return last.paymentInstructions;
  // A client's first contract: where they said invoices go, in their contracting details (2026-12-04).
  if (input.party === "CLIENT" && input.clientId) {
    const client = await tx.client.findUnique({ where: { id: input.clientId }, select: { invoiceInstructions: true } });
    return client?.invoiceInstructions ?? null;
  }
  return null;
}

const contractInput = z.object({
  name: z.string().trim().min(1, "Give the contract a name").max(300),
  documentUrl: link.optional(),
  signedOn: optionalDay.optional(),
  totalCents: z.number().int().min(0).nullable().optional(),
  /** Taxes on top of the total (doc §7.1) — the rooms are the total, payments shares of it. */
  taxCents: z.number().int().min(0).nullable().optional(),
  currency: z.string().length(3).optional(),
  notes: text.optional(),
  /** Where the invoice goes, or how payment is made: an address, a portal (doc §7.1, 2026-11-24). */
  paymentInstructions: text.optional(),
  ownerId: z.string().nullable().optional(),
  noCancellationTerms: z.boolean().optional(),
  /** What the signed agreement says it covers, checked against the stock sheet (doc §7.1, 2026-12-16). */
  agreedUnits: z.number().int().min(0).max(100_000).nullable().optional(),
  agreedNights: z.number().int().min(0).max(10_000_000).nullable().optional(),
  /** Days before each payment and cancellation deadline the account manager is emailed (doc §7.1); empty for none. */
  reminderDays: z
    .array(z.number().int().min(0, "Reminder days are 0 (on the day) or more.").max(365, "A reminder can be at most 365 days before."))
    .max(8, "At most 8 reminders.")
    .transform((days) => [...new Set(days)].sort((a, b) => b - a))
    .optional(),
});

const paymentInput = z.object({
  description: z.string().trim().min(1, "Say what the payment is, like 1st deposit").max(500),
  dueOn: day,
  percentBasisPoints: share,
  amountCents: z.number().int().min(0).nullable(),
  /** Also takes all of the contract's taxes — "30% + tax 100%". */
  plusTaxes: z.boolean().default(false),
  /** On top of the total, not part of it — a security or tax deposit. */
  deposit: z.boolean().default(false),
  status: z.nativeEnum(PaymentStatus),
  paidOn: optionalDay,
  invoiceUrl: link,
  proofUrl: link,
  beneficiary: z.string().max(300),
});

const cancellationInput = z.object({
  kind: z.nativeEnum(CancellationKind),
  cutoffOn: day,
  percentBasisPoints: share,
  appliesTo: z.string().max(500),
  roomType: z.string().max(200),
  feeBasisPoints: share,
  remarks: text,
  /** Whole rooms or units for their stay, or room-nights; null shows both (2026-12-16). */
  counts: z.nativeEnum(CancellationCount).nullable().default(null),
  /** The agreement's own number that may go, used instead of the share. */
  agreedQuantity: z.number().int().min(0).max(10_000_000).nullable().default(null),
});

/** One line per field of a payment or deadline that changed, for the contract's history. */
function describe(before: Record<string, unknown> | null, after: Record<string, unknown>, labels: Record<string, string>) {
  if (!before) return null;
  return diffFields(before, after, Object.entries(labels).map(([key, label]) => ({ key, label })));
}

const readablePayment = (payment: Prisma.ContractPaymentGetPayload<object>) => ({
  description: payment.description,
  dueOn: formatDate(payment.dueOn),
  share: percent(payment.percentBasisPoints),
  amount: payment.amountCents === null ? null : String(payment.amountCents / 100),
  plusTaxes: payment.plusTaxes ? "plus all taxes" : null,
  deposit: payment.deposit ? "deposit, on top of the total" : null,
  status: paymentStatusLabels[payment.status],
  paidOn: payment.paidOn ? formatDate(payment.paidOn) : null,
});

export const financeRouter = createTRPCRouter({
  /** Every contract, for an event or all of them, each with what it still lacks. */
  contracts: protectedProcedure
    .input(
      z.object({
        eventId: z.string().optional(),
        party: z.nativeEnum(ContractParty).optional(),
        salesRequestId: z.string().optional(),
        propertyId: z.string().optional(),
        /** A contractor's contracts, for its page (doc §3.11). */
        contractorId: z.string().optional(),
        /** A client's contracts, for their page and for choosing what an addendum adds to (doc §4.11). */
        clientId: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const contracts = await ctx.db.contract.findMany({
        where: {
          eventId: input.eventId,
          party: input.party,
          salesRequestId: input.salesRequestId,
          // A property's contracts include those that cover it alongside another (doc §7.1).
          ...(input.propertyId && { OR: [{ propertyId: input.propertyId }, { alsoCovers: { some: { id: input.propertyId } } }] }),
          contractorId: input.contractorId,
          clientId: input.clientId,
        },
        orderBy: [{ event: { startDate: "asc" } }, { name: "asc" }],
        include: contractInclude,
      });
      // What the agreement says against the stock sheet, for those where it was written down.
      const checked = contracts.filter((contract) => contract.agreedUnits !== null || contract.agreedNights !== null);
      const { held } = await heldUnderContracts(ctx.db, checked);
      return contracts.map((contract) => ({ ...contract, missing: missingTerms({ ...contract, agreement: agreementCheck(contract, held.get(contract.id)) }) }));
    }),

  /** One contract in full: its terms, and what is due and open. */
  contract: protectedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    await lockContractRates(ctx.db, [input.id]);
    const contract = await ctx.db.contract.findUnique({
      where: { id: input.id },
      include: {
        ...contractInclude,
        payments: { orderBy: [{ dueOn: "asc" }, { createdAt: "asc" }] },
        cancellations: { orderBy: [{ cutoffOn: "asc" }, { createdAt: "asc" }] },
      },
    });
    if (!contract) return null;
    const { held, untied } = await heldUnderContracts(ctx.db, [contract]);
    const agreement = agreementCheck(contract, held.get(contract.id));
    return {
      ...contract,
      agreement: agreement && { ...agreement, untied: untied.has(contract.id) },
      missing: missingTerms({ ...contract, agreement }),
      payments: contract.payments.map((payment) => ({ ...payment, amount: paymentAmount(payment, contract) })),
    };
  }),

  /**
   * Who a new contract can be with on this event: the hotels on its list, any
   * client, or one of this event's contractors (doc §3.11).
   */
  counterparties: protectedProcedure
    .input(z.object({ eventId: z.string(), party: z.enum(["SUPPLIER", "CLIENT", "CONTRACTOR"]) }))
    .query(async ({ ctx, input }) => {
      if (input.party === "CONTRACTOR") {
        const contractors = await ctx.db.contractor.findMany({
          where: { eventId: input.eventId },
          orderBy: { name: "asc" },
          select: { id: true, name: true, kind: true, service: true },
        });
        return contractors.map((contractor) => ({ id: contractor.id, label: contractor.name, detail: contractorWhat(contractor) }));
      }
      if (input.party === "CLIENT") {
        const clients = await ctx.db.client.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, shortName: true } });
        return clients.map((client) => ({ id: client.id, label: client.name, detail: client.shortName }));
      }
      const entries = await ctx.db.scoutingEntry.findMany({
        where: { eventId: input.eventId },
        select: { property: { select: { id: true, name: true, provider: { select: { id: true, name: true } } } } },
        orderBy: { property: { name: "asc" } },
      });
      // The provider, so a contract can also cover its other properties (doc §7.1).
      return entries.map((entry) => ({
        id: entry.property.id,
        label: entry.property.name,
        detail: entry.property.provider?.name ?? null,
        providerId: entry.property.provider?.id ?? null,
      }));
    }),

  createContract: protectedProcedure
    .input(
      contractInput.extend({
        party: z.nativeEnum(ContractParty),
        eventId: z.string(),
        propertyId: z.string().optional(),
        /** The same provider's other properties this contract also covers (doc §7.1). */
        alsoPropertyIds: z.array(z.string()).max(50).optional(),
        /** A contractor instead of a hotel, on a supplier contract (doc §3.11). */
        contractorId: z.string().optional(),
        clientId: z.string().optional(),
        salesRequestId: z.string().optional(),
        /** Registered on the way to marking its sales request Signed: the request moves too. */
        markRequestSigned: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.party === "SUPPLIER" && !input.propertyId === !input.contractorId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Choose the hotel or the contractor this contract is with." });
      }
      if (input.party === "SUPPLIER" && input.contractorId && !input.propertyId) {
        const contractor = await ctx.db.contractor.findUnique({ where: { id: input.contractorId }, select: { eventId: true } });
        if (contractor?.eventId !== input.eventId) throw new TRPCError({ code: "BAD_REQUEST", message: "That contractor works on another event." });
      }
      if (input.party === "CLIENT" && !input.clientId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Choose the client this contract is with." });
      }
      if (input.salesRequestId) {
        const request = await ctx.db.salesRequest.findUnique({ where: { id: input.salesRequestId }, select: { clientId: true } });
        if (request?.clientId !== input.clientId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "That sales request is not this client's." });
        }
      }
      if (input.markRequestSigned && (input.party !== "CLIENT" || !input.salesRequestId)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Only a client contract from a sales request can mark it signed." });
      }
      return ctx.db.$transaction(async (tx) => {
      const also = input.party === "SUPPLIER" ? await checkAlsoCovers(tx, input.propertyId ?? null, input.alsoPropertyIds ?? []) : [];
      const contract = await tx.contract.create({
        data: {
          party: input.party,
          name: input.name,
          eventId: input.eventId,
          propertyId: input.party === "SUPPLIER" ? (input.propertyId ?? null) : null,
          contractorId: input.party === "SUPPLIER" && !input.propertyId ? (input.contractorId ?? null) : null,
          clientId: input.party === "CLIENT" ? input.clientId : null,
          salesRequestId: input.party === "CLIENT" ? (input.salesRequestId ?? null) : null,
          documentUrl: blank(input.documentUrl),
          signedOn: toDay(input.signedOn),
          totalCents: input.totalCents ?? null,
          taxCents: input.totalCents != null ? (input.taxCents ?? null) : null,
          currency: input.totalCents != null ? (input.currency ?? "USD") : null,
          notes: blank(input.notes),
          paymentInstructions: blank(input.paymentInstructions) ?? (await earlierInstructions(tx, input)),
          ownerId: input.ownerId ?? ctx.session.user.id,
          noCancellationTerms: input.noCancellationTerms ?? false,
          agreedUnits: input.agreedUnits ?? null,
          agreedNights: input.agreedNights ?? null,
          ...(also.length > 0 && { alsoCovers: { connect: also.map((property) => ({ id: property.id })) } }),
        },
      });
      await logAudit(tx, {
        actorId: ctx.session.user.id,
        entity: "Contract",
        entityId: contract.id,
        summary: also.length ? `Contract added, also covering ${also.map((property) => property.name).join(", ")}` : "Contract added",
      });
      if (input.markRequestSigned) await moveStage(tx, ctx.session.user.id, input.salesRequestId!, "CONTRACTED");
      return contract;
      });
    }),

  /** Change a contract's own details; its payments are changed one by one. */
  updateContract: protectedProcedure
    .input(contractInput.partial().extend({ id: z.string(), alsoPropertyIds: z.array(z.string()).max(50).optional() }))
    .mutation(async ({ ctx, input }) => {
      const before = await ctx.db.contract.findUniqueOrThrow({ where: { id: input.id }, include: { owner: person, alsoCovers: { select: { id: true, name: true } } } });
      if (input.alsoPropertyIds !== undefined) {
        if (before.party !== "SUPPLIER") throw new TRPCError({ code: "BAD_REQUEST", message: "Only a supplier contract covers properties." });
        const also = await checkAlsoCovers(ctx.db, before.propertyId, input.alsoPropertyIds);
        const was = new Set(before.alsoCovers.map((property) => property.id));
        const now = new Set(also.map((property) => property.id));
        const added = also.filter((property) => !was.has(property.id));
        const dropped = before.alsoCovers.filter((property) => !now.has(property.id));
        if (added.length || dropped.length) {
          // A property it stops covering keeps no rooms bought under it.
          if (dropped.length) {
            const held = await ctx.db.roomNight.count({ where: { acquisitionContractId: before.id, slot: { category: { propertyId: { in: dropped.map((property) => property.id) } } } } });
            if (held > 0) {
              throw new TRPCError({ code: "BAD_REQUEST", message: `Nothing was changed. Rooms at ${dropped.map((property) => property.name).join(", ")} are bought under this contract.` });
            }
          }
          await ctx.db.contract.update({ where: { id: before.id }, data: { alsoCovers: { set: also.map((property) => ({ id: property.id })) } } });
          const words = [
            added.length ? `now also covers ${added.map((property) => property.name).join(", ")}` : "",
            dropped.length ? `no longer covers ${dropped.map((property) => property.name).join(", ")}` : "",
          ].filter(Boolean);
          await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Contract", entityId: before.id, summary: `Contract ${words.join("; ")}` });
        }
      }
      const data: Prisma.ContractUncheckedUpdateInput = {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.documentUrl !== undefined && { documentUrl: blank(input.documentUrl) }),
        ...(input.signedOn !== undefined && { signedOn: toDay(input.signedOn) }),
        ...(input.totalCents !== undefined && {
          totalCents: input.totalCents,
          currency: input.totalCents === null ? null : (input.currency ?? before.currency ?? "USD"),
        }),
        ...(input.taxCents !== undefined && { taxCents: input.taxCents }),
        ...(input.notes !== undefined && { notes: blank(input.notes) }),
        ...(input.paymentInstructions !== undefined && { paymentInstructions: blank(input.paymentInstructions) }),
        ...(input.ownerId !== undefined && { ownerId: input.ownerId }),
        ...(input.noCancellationTerms !== undefined && { noCancellationTerms: input.noCancellationTerms }),
        ...(input.reminderDays !== undefined && { reminderDays: input.reminderDays }),
        ...(input.agreedUnits !== undefined && { agreedUnits: input.agreedUnits }),
        ...(input.agreedNights !== undefined && { agreedNights: input.agreedNights }),
      };
      const after = await ctx.db.contract.update({ where: { id: input.id }, data, include: { owner: person } });
      await lockContractRates(ctx.db, [input.id]);
      const readable = (c: typeof after) => ({
        name: c.name,
        documentUrl: c.documentUrl,
        signedOn: c.signedOn ? formatDate(c.signedOn) : null,
        total: c.totalCents !== null && c.currency ? formatMoney(c.totalCents, c.currency) : null,
        taxes: c.taxCents !== null && c.currency ? formatMoney(c.taxCents, c.currency) : null,
        notes: c.notes,
        paymentInstructions: c.paymentInstructions,
        owner: c.owner?.name ?? c.owner?.email ?? null,
        noCancellationTerms: c.noCancellationTerms ? "No cancellation terms" : null,
        reminders: reminderWords(c.reminderDays) || "None",
        agreedUnits: c.agreedUnits === null ? null : String(c.agreedUnits),
        agreedNights: c.agreedNights === null ? null : String(c.agreedNights),
      });
      const changes = describe(readable(before), readable(after), {
        name: "Name",
        documentUrl: "Signed PDF",
        signedOn: "Signed on",
        total: "Total",
        taxes: "Taxes on top",
        notes: "Notes",
        paymentInstructions: "Invoice and payment instructions",
        owner: "Account manager",
        noCancellationTerms: "Cancellation terms",
        reminders: "Reminders",
        agreedUnits: "Rooms or units in the agreement",
        agreedNights: "Room-nights in the agreement",
      });
      if (changes) {
        await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Contract", entityId: input.id, summary: "Contract updated", changes });
      }
      return after;
    }),

  /** Add a payment to a contract, or change one. */
  /**
   * Delete a contract made by mistake or twice — say one a quotation made
   * when the contract was already there (doc §7.1). Refused once it is
   * relied on: rooms bought or sold under it, a client's signature it
   * records, a contracted request or an addendum that rests on it. Its
   * payments and cut-offs go with it; a quotation that made it stays
   * accepted, no longer tied to it.
   */
  removeContract: protectedProcedure.input(z.object({ id: z.string() })).mutation(({ ctx, input }) =>
    ctx.db.$transaction(async (tx) => {
      const contract = await tx.contract.findUniqueOrThrow({
        where: { id: input.id },
        include: {
          _count: { select: { acquisitionNights: true, salesNights: true, addenda: true } },
          offer: { select: { id: true } },
          salesRequest: { select: { stage: true } },
        },
      });
      const nights = contract._count.acquisitionNights + contract._count.salesNights;
      const refuse = (message: string) => {
        throw new TRPCError({ code: "BAD_REQUEST", message });
      };
      if (nights) refuse(`${nights} ${nights === 1 ? "room-night is" : "room-nights are"} ${contract.party === "SUPPLIER" ? "bought" : "sold"} under it — move them to another contract on the stock sheet first.`);
      if (contract.offer) refuse("It records the client signing their offer — it cannot be deleted.");
      // A contracted request needs a client contract to stand on — this one only when it is the last (the
      // owner, 2026-11-18: FDFA's contract typed by hand, then made again from the signed offer).
      if (contract.salesRequestId && contract.salesRequest?.stage === "CONTRACTED") {
        const another = await tx.contract.count({ where: { salesRequestId: contract.salesRequestId, party: contract.party, id: { not: contract.id } } });
        if (!another) refuse("Its sales request is contracted on it — move the request back a step first.");
      }
      if (contract._count.addenda) refuse("An addendum is tied to it — untie the addendum first.");
      // A quotation that made it moves to the hotel's one other contract for the event, if there is exactly one —
      // the contract it duplicated — so it does not offer to make the contract again.
      const others = contract.propertyId
        ? await tx.contract.findMany({ where: { propertyId: contract.propertyId, eventId: contract.eventId, id: { not: contract.id } }, select: { id: true }, take: 2 })
        : [];
      if (others.length === 1) await tx.quotation.updateMany({ where: { contractId: contract.id }, data: { contractId: others[0]!.id } });
      await tx.contract.delete({ where: { id: input.id } });
      const summary = `Contract deleted: ${contract.name}`;
      await logAudit(tx, { actorId: ctx.session.user.id, entity: "Contract", entityId: contract.id, summary });
      // Said where people look afterwards: the hotel's log, or the client's history.
      if (contract.propertyId) await logAudit(tx, { actorId: ctx.session.user.id, entity: "Property", entityId: contract.propertyId, summary });
      if (contract.clientId) await logAudit(tx, { actorId: ctx.session.user.id, entity: "Client", entityId: contract.clientId, summary });
    }),
  ),

  savePayment: protectedProcedure
    .input(z.object({ contractId: z.string(), id: z.string().optional(), payment: paymentInput }))
    .mutation(async ({ ctx, input }) => {
      const { payment } = input;
      if (payment.percentBasisPoints === null && payment.amountCents === null) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Give the payment's share of the total, like 20%, or a set amount." });
      }
      const data = {
        description: payment.description,
        dueOn: parseDay(payment.dueOn),
        // A share and a set amount never both: the share wins, as the total may change.
        percentBasisPoints: payment.percentBasisPoints,
        amountCents: payment.percentBasisPoints !== null ? null : payment.amountCents,
        plusTaxes: payment.plusTaxes,
        deposit: payment.deposit,
        status: payment.status,
        paidOn: payment.status === "PAID" || payment.status === "REFUND" ? (toDay(payment.paidOn) ?? today()) : null,
        invoiceUrl: blank(payment.invoiceUrl),
        proofUrl: blank(payment.proofUrl),
        beneficiary: blank(payment.beneficiary),
      };
      const before = input.id ? await ctx.db.contractPayment.findUniqueOrThrow({ where: { id: input.id } }) : null;
      if (before && before.contractId !== input.contractId) throw new TRPCError({ code: "BAD_REQUEST", message: "That payment is on another contract." });
      const saved = before
        ? await ctx.db.contractPayment.update({ where: { id: before.id }, data })
        : await ctx.db.contractPayment.create({ data: { ...data, contractId: input.contractId } });
      await logAudit(ctx.db, {
        actorId: ctx.session.user.id,
        entity: "Contract",
        entityId: input.contractId,
        summary: `${before ? "Payment updated" : "Payment added"}: ${saved.description}`,
        changes: describe(before && readablePayment(before), readablePayment(saved), {
          description: "Payment",
          dueOn: "Due",
          share: "Share",
          amount: "Amount",
          plusTaxes: "Taxes",
          deposit: "Deposit",
          status: "Status",
          paidOn: "Paid on",
        }),
      });
      return saved;
    }),

  /** Move a payment on — invoiced, paid — straight from a list. */
  setPaymentStatus: protectedProcedure
    .input(z.object({ id: z.string(), status: z.nativeEnum(PaymentStatus) }))
    .mutation(async ({ ctx, input }) => {
      const before = await ctx.db.contractPayment.findUniqueOrThrow({ where: { id: input.id } });
      const saved = await ctx.db.contractPayment.update({
        where: { id: input.id },
        data: { status: input.status, paidOn: isSettled(input.status) ? (before.paidOn ?? today()) : null },
      });
      await logAudit(ctx.db, {
        actorId: ctx.session.user.id,
        entity: "Contract",
        entityId: before.contractId,
        summary: `Payment ${paymentStatusLabels[input.status].toLowerCase()}: ${before.description}`,
        changes: `Status: ${paymentStatusLabels[before.status]} → ${paymentStatusLabels[input.status]}`,
      });
      return saved;
    }),

  removePayment: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const removed = await ctx.db.contractPayment.delete({ where: { id: input.id } });
    await logAudit(ctx.db, {
      actorId: ctx.session.user.id,
      entity: "Contract",
      entityId: removed.contractId,
      summary: `Payment removed: ${removed.description}`,
      changes: `Was due ${formatDate(removed.dueOn)}${removed.percentBasisPoints !== null ? `, ${percent(removed.percentBasisPoints)}` : ""}`,
    });
  }),

  /** Add a cancellation deadline to a contract, or change one. */
  saveCancellation: protectedProcedure
    .input(z.object({ contractId: z.string(), id: z.string().optional(), cancellation: cancellationInput }))
    .mutation(async ({ ctx, input }) => {
      const { cancellation } = input;
      const data = {
        kind: cancellation.kind,
        cutoffOn: parseDay(cancellation.cutoffOn),
        percentBasisPoints: cancellation.percentBasisPoints,
        appliesTo: blank(cancellation.appliesTo),
        roomType: blank(cancellation.roomType),
        feeBasisPoints: cancellation.feeBasisPoints,
        remarks: blank(cancellation.remarks),
        counts: cancellation.counts,
        agreedQuantity: cancellation.agreedQuantity,
      };
      const before = input.id ? await ctx.db.contractCancellation.findUniqueOrThrow({ where: { id: input.id } }) : null;
      if (before && before.contractId !== input.contractId) throw new TRPCError({ code: "BAD_REQUEST", message: "That deadline is on another contract." });
      const saved = before
        ? await ctx.db.contractCancellation.update({ where: { id: before.id }, data })
        : await ctx.db.contractCancellation.create({ data: { ...data, contractId: input.contractId } });
      const readable = (c: typeof saved) => ({
        kind: cancellationKindLabels[c.kind],
        cutoffOn: formatDate(c.cutoffOn),
        share: percent(c.percentBasisPoints),
        appliesTo: c.appliesTo,
        roomType: c.roomType,
        fee: percent(c.feeBasisPoints),
        remarks: c.remarks,
        counts: c.counts === "UNITS" ? "Whole rooms or units" : c.counts === "NIGHTS" ? "Room-nights" : null,
        agreedQuantity: c.agreedQuantity === null ? null : String(c.agreedQuantity),
      });
      await logAudit(ctx.db, {
        actorId: ctx.session.user.id,
        entity: "Contract",
        entityId: input.contractId,
        summary: `${before ? "Cancellation deadline updated" : "Cancellation deadline added"}: ${cancellationKindLabels[saved.kind]}, ${formatDate(saved.cutoffOn)}`,
        changes: describe(before && readable(before), readable(saved), {
          kind: "Kind",
          cutoffOn: "Cut-off",
          share: "Share",
          appliesTo: "Applies to",
          roomType: "Room type",
          fee: "Fee",
          remarks: "Remarks",
          counts: "What can go",
          agreedQuantity: "Number that may go",
        }),
      });
      return saved;
    }),

  /** Say a deadline has been dealt with — or not, after all. Nothing else changes (§2.4). */
  setHandled: protectedProcedure
    .input(z.object({ id: z.string(), handled: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const saved = await ctx.db.contractCancellation.update({
        where: { id: input.id },
        data: { handledOn: input.handled ? today() : null },
      });
      await logAudit(ctx.db, {
        actorId: ctx.session.user.id,
        entity: "Contract",
        entityId: saved.contractId,
        summary: `Cancellation deadline ${input.handled ? "dealt with" : "reopened"}: ${cancellationKindLabels[saved.kind]}, ${formatDate(saved.cutoffOn)}`,
      });
      return saved;
    }),

  removeCancellation: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const removed = await ctx.db.contractCancellation.delete({ where: { id: input.id } });
    await logAudit(ctx.db, {
      actorId: ctx.session.user.id,
      entity: "Contract",
      entityId: removed.contractId,
      summary: `Cancellation deadline removed: ${cancellationKindLabels[removed.kind]}, ${formatDate(removed.cutoffOn)}`,
    });
  }),

  /**
   * Read the contract's signed PDF (doc §7.1, the owner 2026-12-16): its payment and cancellation
   * terms as signed, and how they differ from what the contract holds. Changes nothing.
   */
  readSignedPdf: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const contract = await ctx.db.contract.findUniqueOrThrow({
      where: { id: input.id },
      select: { documentUrl: true, signedOn: true, party: true, totalCents: true, payments: { select: { description: true, dueOn: true, percentBasisPoints: true, amountCents: true, status: true, invoiceNumber: true, invoiceUrl: true } }, cancellations: { select: { kind: true, cutoffOn: true, percentBasisPoints: true, feeBasisPoints: true } } },
    });
    const terms = await readSignedTerms(ctx.db, contract);
    return { terms, differences: termDifferences(contract, terms), paymentsReplaceable: paymentsUntouched(contract.payments) };
  }),

  /**
   * Take the terms read from the signed PDF onto the contract: its cancellation lines, its
   * payments, or both — replacing what is there. Payments are replaced only while none is
   * invoiced or paid. A cancellation term with no date goes in the notes.
   */
  useSignedTerms: protectedProcedure
    .input(z.object({ id: z.string(), payments: z.boolean(), cancellations: z.boolean(), terms: signedTermsSchema }))
    .mutation(async ({ ctx, input }) => {
      const contract = await ctx.db.contract.findUniqueOrThrow({ where: { id: input.id }, include: { payments: true } });
      const { terms } = input;
      if (input.payments) {
        if (!paymentsUntouched(contract.payments)) throw new TRPCError({ code: "BAD_REQUEST", message: "A payment is already invoiced or paid — change the payments one by one." });
        const undated = terms.payments.find((payment) => !payment.onSignature && !payment.dueOn);
        if (undated) throw new TRPCError({ code: "BAD_REQUEST", message: `"${undated.description}" has no date in the PDF — add the payments by hand.` });
        if (!terms.payments.length) throw new TRPCError({ code: "BAD_REQUEST", message: "The PDF has no payments to take." });
      }
      const signedOn = contract.signedOn ?? today();
      await ctx.db.$transaction(async (tx) => {
        if (input.payments) {
          await tx.contractPayment.deleteMany({ where: { contractId: contract.id } });
          await tx.contractPayment.createMany({
            data: terms.payments.map((payment, index) => ({
              contractId: contract.id,
              description: payment.onSignature ? "On signature" : payment.description.trim() || `Payment ${index + 1}`,
              dueOn: payment.onSignature ? signedOn : parseDay(payment.dueOn!),
              percentBasisPoints: payment.percent !== null ? Math.round(payment.percent * 100) : null,
              amountCents: payment.percent === null && payment.amount !== null ? Math.round(payment.amount * 100) : null,
            })),
          });
          await logAudit(tx, {
            actorId: ctx.session.user.id,
            entity: "Contract",
            entityId: contract.id,
            summary: "Payment terms taken from the signed PDF",
            changes: terms.payments.map((payment) => `${payment.onSignature ? "On signature" : formatDate(parseDay(payment.dueOn!))}: ${payment.percent !== null ? `${payment.percent}%` : payment.amount}`).join(" · "),
          });
        }
        if (input.cancellations) {
          await tx.contractCancellation.deleteMany({ where: { contractId: contract.id } });
          const dated = terms.cancellations.filter((cut) => cut.cutoffOn);
          await tx.contractCancellation.createMany({
            data: dated.map((cut) => ({
              contractId: contract.id,
              kind: cut.kind,
              cutoffOn: parseDay(cut.cutoffOn!),
              percentBasisPoints: cut.percent !== null ? Math.round(cut.percent * 100) : null,
              feeBasisPoints: cut.feePercent !== null ? Math.round(cut.feePercent * 100) : null,
              appliesTo: cut.appliesTo?.trim() || null,
              roomType: cut.roomType?.trim() || null,
              remarks: cut.remarks?.trim() || null,
            })),
          });
          const undated = terms.cancellations.filter((cut) => !cut.cutoffOn && cut.remarks);
          await tx.contract.update({
            where: { id: contract.id },
            data: {
              noCancellationTerms: terms.noCancellation || terms.cancellations.length === 0,
              ...(undated.length && { notes: [contract.notes, ...undated.map((cut) => `Cancellation: ${cut.remarks}`)].filter(Boolean).join("\n\n") }),
            },
          });
          await logAudit(tx, {
            actorId: ctx.session.user.id,
            entity: "Contract",
            entityId: contract.id,
            summary: "Cancellation terms taken from the signed PDF",
            changes: terms.noCancellation
              ? "No cancellation permitted"
              : terms.cancellations
                  .map((cut) => `${cancellationKindLabels[cut.kind]}${cut.cutoffOn ? ` ${formatDate(parseDay(cut.cutoffOn))}` : ""}${cut.percent !== null ? `, ${cut.percent}%` : ""}${cut.feePercent !== null ? `, fee ${cut.feePercent}%` : ""}`)
                  .join(" · "),
          });
        }
      });
    }),

  /**
   * The Payments page: what we owe suppliers, or what clients owe us, soonest
   * first — open ones by default.
   */
  payments: protectedProcedure
    .input(
      z.object({
        party: z.nativeEnum(ContractParty),
        show: z.enum(["open", "settled", "all"]).default("open"),
        eventId: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const payments = await ctx.db.contractPayment.findMany({
        where: {
          contract: { party: input.party, eventId: input.eventId },
          ...(input.show === "open" && { status: { notIn: ["PAID", "REFUND"] } }),
          ...(input.show === "settled" && { status: { in: ["PAID", "REFUND"] } }),
        },
        orderBy: [{ dueOn: "asc" }, { createdAt: "asc" }],
        take: 1000,
        include: {
          contract: {
            select: {
              id: true,
              name: true,
              totalCents: true,
              taxCents: true,
              currency: true,
              paymentInstructions: true,
              event: { select: { id: true, name: true } },
              property: { select: { id: true, name: true } },
              contractor: { select: { id: true, name: true } },
              client: { select: { id: true, name: true } },
            },
          },
        },
      });
      return payments.map((payment) => ({
        ...payment,
        amount: paymentAmount(payment, payment.contract),
        counterparty: counterparty(payment.contract),
      }));
    }),

  /**
   * The Cancellations page: supplier and client cut-offs, soonest first — each with what it lets
   * go in numbers, from the room-nights its contract holds (doc §7.1).
   */
  cancellations: protectedProcedure
    .input(
      z.object({
        party: z.nativeEnum(ContractParty).optional(),
        show: z.enum(["open", "handled", "all"]).default("open"),
        eventId: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const rows = await ctx.db.contractCancellation.findMany({
        where: {
          contract: { party: input.party, eventId: input.eventId },
          ...(input.show === "open" && { handledOn: null }),
          ...(input.show === "handled" && { handledOn: { not: null } }),
        },
        orderBy: [{ cutoffOn: "asc" }, { createdAt: "asc" }],
        take: 1000,
        include: {
          contract: {
            select: {
              id: true,
              name: true,
              party: true,
              eventId: true,
              propertyId: true,
              alsoCovers: { select: { id: true, name: true }, orderBy: { name: "asc" } },
              salesRequestId: true,
              event: { select: { id: true, name: true } },
              property: { select: { id: true, name: true } },
              contractor: { select: { id: true, name: true } },
              client: { select: { id: true, name: true } },
            },
          },
        },
      });
      // What each contract holds: bought from a supplier, sold to a client (rooms, not parking).
      const contracts = [...new Map(rows.map((row) => [row.contractId, row.contract])).values()];
      const { held, untied } = await heldUnderContracts(ctx.db, contracts);
      return rows.map((row) => {
        const amount = cancellableAmount(held.get(row.contractId) ?? [], row.percentBasisPoints, row.roomType, row.agreedQuantity);
        return {
          ...row,
          counterparty: counterparty(row.contract),
          amount: amount && { ...amount, untied: untied.has(row.contractId) },
        };
      });
    }),

  /** For the menu's Finances panel: what is due or overdue, and contracts missing their terms. */
  summary: protectedProcedure.query(async ({ ctx }) => {
    const [me, supplierDue, clientDue, cutoffs, contracts] = await Promise.all([
      ctx.db.user.findUnique({ where: { id: ctx.session.user.id }, select: { paymentAlerts: true } }),
      // The red count beside Finances in the menu (the team, 2026-12-15).
      ctx.db.contractPayment.count({ where: { ...paymentsDueWhere(), contract: { party: "SUPPLIER" } } }),
      ctx.db.contractPayment.count({ where: { ...paymentsDueWhere(), contract: { party: "CLIENT" } } }),
      ctx.db.contractCancellation.count({ where: { handledOn: null, cutoffOn: { lte: addDays(today(), 30) } } }),
      ctx.db.contract.findMany({ select: { id: true, party: true, eventId: true, propertyId: true, salesRequestId: true, alsoCovers: { select: { id: true } }, agreedUnits: true, agreedNights: true, documentUrl: true, totalCents: true, taxCents: true, noCancellationTerms: true, _count: { select: { payments: true, cancellations: true } }, payments: { select: { percentBasisPoints: true, amountCents: true, plusTaxes: true, deposit: true } } } }),
    ]);
    return {
      supplierDue,
      clientDue,
      // Whether the menu shows the red count of them (only Ami, Brandon, Megan and Volki, the owner 2026-12-15).
      paymentAlerts: Boolean(me?.paymentAlerts),
      cutoffs,
      incomplete: await (async () => {
        const { held } = await heldUnderContracts(ctx.db, contracts.filter((contract) => contract.agreedUnits !== null || contract.agreedNights !== null));
        return contracts.filter((contract) => missingTerms({ ...contract, agreement: agreementCheck(contract, held.get(contract.id)) }).length > 0).length;
      })(),
    };
  }),
});
