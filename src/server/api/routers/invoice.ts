import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { dayKey, parseDay } from "~/lib/dates";
import { invoiceFileName } from "~/lib/invoice";
import { abaninjaConfigured, abaninjaCustomers, abaninjaInvoicePdf, abaninjaProduct, AbaNinjaError, createAbaninjaInvoice, isRealCompany, testingSite } from "~/server/abaninja";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { logAudit } from "~/server/audit";
import { invoiceDraft, joinPdfs, scheduleFor, storeInvoicePdf } from "~/server/invoices";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const todayKey = () => dayKey(new Date());
const said = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");

/** The short name on the schedule and the file: as the client is called in AbaNinja ("BBC"), else in OS. */
const shortName = (client: { name: string; abaninjaName: string | null }) => client.abaninjaName ?? client.name;

/**
 * Client invoices made in AbaNinja from a client contract's payment (doc §7.2, the owner
 * 2026-12-14: "a create invoice button … the PDF visible in OS that we can then send to our
 * client"): the client is linked once to its AbaNinja customer; the invoice is checked in a
 * popup, made there on the event's product, and its PDF — with our schedule behind it — kept
 * on the payment, which moves to Invoice issued.
 */
export const invoiceRouter = createTRPCRouter({
  /** Whether this site is connected to AbaNinja. */
  configured: protectedProcedure.query(() => abaninjaConfigured()),

  /** AbaNinja's customers, to link a client to one. */
  customers: protectedProcedure.query(async () => {
    if (!abaninjaConfigured()) return [];
    try {
      return await abaninjaCustomers();
    } catch (error) {
      throw new TRPCError({ code: "BAD_GATEWAY", message: said(error) });
    }
  }),

  /** Link a client to their AbaNinja customer — their invoices are made out to it. */
  linkClient: protectedProcedure
    .input(z.object({ clientId: z.string(), companyUuid: z.string(), addressUuid: z.string(), customerNumber: z.string(), name: z.string(), kind: z.enum(["company", "person"]) }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.client.update({
        where: { id: input.clientId },
        data: {
          abaninjaCompanyUuid: input.kind === "person" ? `person:${input.companyUuid}` : input.companyUuid,
          abaninjaAddressUuid: input.addressUuid,
          abaninjaCustomerNumber: input.customerNumber,
          abaninjaName: input.name,
        },
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Client", entityId: input.clientId, summary: `Linked to AbaNinja customer ${input.customerNumber} ${input.name}` });
      return { ok: true };
    }),

  /** What the invoice for this payment would say, ready to check — and what stops it. */
  draft: protectedProcedure.input(z.object({ paymentId: z.string(), invoiceDate: day.optional() })).query(async ({ ctx, input }) => {
    const draft = await invoiceDraft(ctx.db, input.paymentId, parseDay(input.invoiceDate ?? todayKey()));
    return {
      configured: abaninjaConfigured(),
      // A test site on the real company: invoices are refused (doc §7.2).
      blocked: isRealCompany() && testingSite(),
      company: isRealCompany() ? "We Lodge AG" : "the test company",
      clientId: draft.client?.id ?? null,
      clientName: draft.client?.name ?? null,
      customer: draft.client?.abaninjaCustomerNumber ? { number: draft.client.abaninjaCustomerNumber, name: draft.client.abaninjaName } : null,
      productCode: draft.contract.event.abaninjaProductCode,
      eventCode: draft.contract.event.invoiceCode,
      description: draft.payment.description,
      instalment: draft.instalment,
      onSignature: draft.onSignature,
      amountCents: draft.amountCents,
      currency: draft.currency,
      text: draft.text,
      reference: draft.reference,
      dueOn: dayKey(draft.dueOn),
      lines: draft.lines.length,
      problems: draft.problems,
    };
  }),

  /** Make the invoice in AbaNinja, then keep its PDF, with the schedule behind it, on the payment. */
  create: protectedProcedure
    .input(z.object({ paymentId: z.string(), text: z.string().trim().min(1).max(5000), reference: z.string().trim().max(200), invoiceDate: day, dueOn: day }))
    .mutation(async ({ ctx, input }) => {
      if (!abaninjaConfigured()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "AbaNinja is not connected on this site." });
      const invoiceDate = parseDay(input.invoiceDate);
      const draft = await invoiceDraft(ctx.db, input.paymentId, invoiceDate);
      if (draft.problems.length) throw new TRPCError({ code: "BAD_REQUEST", message: draft.problems.join(" ") });
      const client = draft.client!;
      if (!client.abaninjaCompanyUuid || !client.abaninjaAddressUuid) throw new TRPCError({ code: "BAD_REQUEST", message: "Link the client to their AbaNinja customer first." });
      const productCode = draft.contract.event.abaninjaProductCode!;
      let product;
      try {
        product = await abaninjaProduct(productCode);
      } catch (error) {
        throw new TRPCError({ code: "BAD_GATEWAY", message: said(error) });
      }
      if (!product) throw new TRPCError({ code: "BAD_REQUEST", message: `AbaNinja has no product ${productCode} — check the code on the event.` });
      if (product.vatPercent !== 0) throw new TRPCError({ code: "BAD_REQUEST", message: `Product ${productCode} carries ${product.vatPercent}% VAT in AbaNinja; client invoices are 0%. Fix the product in AbaNinja first.` });

      // Claim the payment, so a second click cannot make a second invoice.
      const claimed = await ctx.db.contractPayment.updateMany({ where: { id: input.paymentId, abaninjaInvoiceUuid: null, invoiceNumber: null }, data: { abaninjaInvoiceUuid: "PENDING" } });
      if (claimed.count === 0) throw new TRPCError({ code: "CONFLICT", message: "An invoice is already being made, or was made, for this payment." });

      let made;
      try {
        const person = client.abaninjaCompanyUuid.startsWith("person:");
        made = await createAbaninjaInvoice({
          customer: { companyUuid: client.abaninjaCompanyUuid.replace(/^person:/, ""), addressUuid: client.abaninjaAddressUuid, kind: person ? "person" : "company" },
          product,
          currency: draft.currency,
          amountCents: draft.amountCents,
          text: input.text,
          reference: input.reference,
          invoiceDate: input.invoiceDate,
          dueDate: input.dueOn,
        });
      } catch (error) {
        await ctx.db.contractPayment.update({ where: { id: input.paymentId }, data: { abaninjaInvoiceUuid: null } });
        throw new TRPCError({ code: "BAD_GATEWAY", message: error instanceof AbaNinjaError ? error.message : `The invoice could not be made: ${said(error)}` });
      }

      const number = made.number ?? "(no number yet)";
      await ctx.db.contractPayment.update({
        where: { id: input.paymentId },
        data: { abaninjaInvoiceUuid: made.uuid, invoiceNumber: made.number, invoicedOn: invoiceDate, invoiceDueOn: parseDay(input.dueOn), status: "INVOICE_ISSUED" },
      });
      await logAudit(ctx.db, {
        actorId: ctx.session.user.id,
        entity: "Contract",
        entityId: draft.contract.id,
        summary: `Invoice ${number} made in AbaNinja for ${draft.payment.description}`,
      });

      // The PDF: a failure here leaves the invoice made, to fetch again with "Get the PDF".
      try {
        const url = await pdfFor(ctx.db, input.paymentId, made.uuid, number, ctx.session.user.id);
        return { number, url, pdfError: null };
      } catch (error) {
        return { number, url: null, pdfError: said(error) };
      }
    }),

  /** Fetch the invoice's PDF again — after a failure, or once AbaNinja has numbered it. */
  refreshPdf: protectedProcedure.input(z.object({ paymentId: z.string() })).mutation(async ({ ctx, input }) => {
    const payment = await ctx.db.contractPayment.findUniqueOrThrow({ where: { id: input.paymentId }, select: { abaninjaInvoiceUuid: true, invoiceNumber: true } });
    if (!payment.abaninjaInvoiceUuid || payment.abaninjaInvoiceUuid === "PENDING") throw new TRPCError({ code: "BAD_REQUEST", message: "No invoice was made for this payment." });
    try {
      const url = await pdfFor(ctx.db, input.paymentId, payment.abaninjaInvoiceUuid, payment.invoiceNumber ?? "invoice", ctx.session.user.id);
      const { contractId } = await ctx.db.contractPayment.findUniqueOrThrow({ where: { id: input.paymentId }, select: { contractId: true } });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Contract", entityId: contractId, summary: `Invoice ${payment.invoiceNumber ?? ""} PDF fetched again from AbaNinja` });
      return { url };
    } catch (error) {
      throw new TRPCError({ code: "BAD_GATEWAY", message: said(error) });
    }
  }),
});

async function pdfFor(db: Parameters<typeof invoiceDraft>[0], paymentId: string, invoiceUuid: string, number: string, userId: string) {
  const payment = await db.contractPayment.findUniqueOrThrow({ where: { id: paymentId }, select: { invoicedOn: true, invoiceDueOn: true } });
  const draft = await invoiceDraft(db, paymentId, payment.invoicedOn ?? new Date());
  const client = draft.client!;
  const invoice = await abaninjaInvoicePdf(invoiceUuid);
  const bytes = await joinPdfs(invoice, await scheduleFor(draft, shortName(client)));
  const name = invoiceFileName(number, shortName(client), draft.amountCents, draft.currency, payment.invoiceDueOn ?? draft.dueOn);
  const url = await storeInvoicePdf(db, bytes, name, userId);
  await db.contractPayment.update({ where: { id: paymentId }, data: { invoiceUrl: url } });
  return url;
}
