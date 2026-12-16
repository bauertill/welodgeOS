import type { CancellationKind } from "generated/prisma";
import { z } from "zod";

import { formatDate } from "~/lib/format";

/**
 * The payment and cancellation terms as a signed agreement states them, read from its PDF
 * (doc §7.1, the owner 2026-12-16: "build the one where it reads the PDF"), and how they differ
 * from what the contract holds. The reading itself is in src/server/signed-terms.ts; this file
 * is the shape and the comparison, which need no AI.
 */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const readPaymentSchema = z.object({
  /** "On signature", "Second payment". */
  description: z.string().max(200),
  onSignature: z.boolean(),
  dueOn: day.nullable(),
  /** A share of the total, like 25 — or null when the payment is a set amount. */
  percent: z.number().min(0).max(100).nullable(),
  amount: z.number().min(0).nullable(),
  /** The clause it comes from, like "6.2". */
  clause: z.string().max(40).nullable(),
});

export const readCancellationSchema = z.object({
  kind: z.enum(["ATTRITION", "RELEASE", "CLIENT_CANCELLATION", "OTHER"]),
  cutoffOn: day.nullable(),
  /** How much may go free of charge, as a share, like 10. */
  percent: z.number().min(0).max(100).nullable(),
  /** What cancelling costs from the cut-off, as a share, like 15. */
  feePercent: z.number().min(0).max(100).nullable(),
  /** "2 family rooms", "63 room-nights". */
  appliesTo: z.string().max(200).nullable(),
  roomType: z.string().max(200).nullable(),
  /** The clause's wording, shortened only where it is long. */
  remarks: z.string().max(1000).nullable(),
  clause: z.string().max(40).nullable(),
});

export const signedTermsSchema = z.object({
  payments: z.array(readPaymentSchema).max(30),
  cancellations: z.array(readCancellationSchema).max(30),
  /** The agreement says no cancellation is permitted at all. */
  noCancellation: z.boolean(),
  total: z.number().min(0).nullable(),
  currency: z.string().max(3).nullable(),
  /** What the reader was not sure of — a date worked out, a clause that reads two ways. */
  doubts: z.array(z.string().max(500)).max(20),
});

export type SignedTerms = z.infer<typeof signedTermsSchema>;
export type ReadPayment = z.infer<typeof readPaymentSchema>;
export type ReadCancellation = z.infer<typeof readCancellationSchema>;

/** What the contract holds now, in the same words. */
export type HeldTerms = {
  signedOn: Date | null;
  totalCents: number | null;
  payments: { description: string; dueOn: Date; percentBasisPoints: number | null; amountCents: number | null }[];
  cancellations: { kind: CancellationKind; cutoffOn: Date; percentBasisPoints: number | null; feeBasisPoints: number | null }[];
};

const dayOf = (date: Date) => date.toISOString().slice(0, 10);
const words = (key: string | null) => (key ? formatDate(new Date(`${key}T00:00:00Z`)) : "no date");
const share = (value: number | null) => (value === null ? "none" : `${Number(value.toFixed(2))}%`);
const fromBp = (bp: number | null) => (bp === null ? null : bp / 100);
const kindWords: Record<CancellationKind, string> = { ATTRITION: "a reduction (attrition)", RELEASE: "a release", CLIENT_CANCELLATION: "a cancellation", OTHER: "other" };

/** A payment's due day as the PDF means it: on signature is the day it was signed. */
const dueOf = (payment: ReadPayment, signedOn: Date | null) => (payment.onSignature ? (signedOn ? dayOf(signedOn) : null) : payment.dueOn);

/**
 * Every way the signed PDF's terms differ from what the contract holds, in plain sentences —
 * empty when they agree. Payments are matched in order of their due day, cancellation lines in
 * order of their cut-off.
 */
export function termDifferences(held: HeldTerms, read: SignedTerms) {
  const out: string[] = [];
  if (read.total !== null && held.totalCents !== null && Math.abs(read.total * 100 - held.totalCents) >= 100)
    out.push(`Total: the PDF says ${read.total.toLocaleString("en-US")}, the contract ${(held.totalCents / 100).toLocaleString("en-US")}.`);

  const heldPayments = [...held.payments].sort((a, b) => a.dueOn.getTime() - b.dueOn.getTime());
  const readPayments = [...read.payments].sort((a, b) => (dueOf(a, held.signedOn) ?? "9999").localeCompare(dueOf(b, held.signedOn) ?? "9999"));
  if (heldPayments.length !== readPayments.length) out.push(`Payments: the PDF has ${readPayments.length}, the contract ${heldPayments.length}.`);
  readPayments.forEach((payment, i) => {
    const mine = heldPayments[i];
    const label = `Payment ${i + 1}${payment.clause ? ` (clause ${payment.clause})` : ""}`;
    if (!mine) return out.push(`${label} is not on the contract: ${share(payment.percent)}${payment.amount !== null ? `, ${payment.amount}` : ""}, due ${payment.onSignature ? "on signature" : words(payment.dueOn)}.`);
    const due = dueOf(payment, held.signedOn);
    if (due !== dayOf(mine.dueOn)) out.push(`${label}: due ${payment.onSignature ? "on signature" : words(due)} in the PDF, ${words(dayOf(mine.dueOn))} on the contract.`);
    if (payment.percent !== null && fromBp(mine.percentBasisPoints) !== payment.percent) out.push(`${label}: ${share(payment.percent)} in the PDF, ${share(fromBp(mine.percentBasisPoints))} on the contract.`);
    if (payment.percent === null && payment.amount !== null && (mine.amountCents === null || Math.abs(mine.amountCents - payment.amount * 100) >= 1))
      out.push(`${label}: ${payment.amount} in the PDF, ${mine.amountCents !== null ? mine.amountCents / 100 : share(fromBp(mine.percentBasisPoints))} on the contract.`);
  });

  if (read.noCancellation && held.cancellations.length) out.push("Cancellation: the PDF permits none, the contract has cancellation lines.");
  const heldCuts = [...held.cancellations].sort((a, b) => a.cutoffOn.getTime() - b.cutoffOn.getTime());
  const readCuts = [...read.cancellations].sort((a, b) => (a.cutoffOn ?? "9999").localeCompare(b.cutoffOn ?? "9999"));
  if (heldCuts.length !== readCuts.length) out.push(`Cancellation: the PDF has ${readCuts.length} ${readCuts.length === 1 ? "line" : "lines"}, the contract ${heldCuts.length}.`);
  readCuts.forEach((cut, i) => {
    const mine = heldCuts[i];
    const label = `Cancellation ${i + 1}${cut.clause ? ` (clause ${cut.clause})` : ""}`;
    if (!mine) return out.push(`${label} is not on the contract: ${kindWords[cut.kind]} from ${words(cut.cutoffOn)}${cut.percent !== null ? `, up to ${share(cut.percent)}` : ""}${cut.feePercent !== null ? `, fee ${share(cut.feePercent)}` : ""}.`);
    if (cut.cutoffOn !== dayOf(mine.cutoffOn)) out.push(`${label}: cut-off ${words(cut.cutoffOn)} in the PDF, ${words(dayOf(mine.cutoffOn))} on the contract.`);
    if (cut.kind !== mine.kind) out.push(`${label}: ${kindWords[cut.kind]} in the PDF, ${kindWords[mine.kind]} on the contract.`);
    if ((cut.percent ?? null) !== fromBp(mine.percentBasisPoints)) out.push(`${label}: share ${share(cut.percent)} in the PDF, ${share(fromBp(mine.percentBasisPoints))} on the contract.`);
    if ((cut.feePercent ?? 0) !== (fromBp(mine.feeBasisPoints) ?? 0)) out.push(`${label}: fee ${share(cut.feePercent)} in the PDF, ${share(fromBp(mine.feeBasisPoints))} on the contract.`);
  });
  return out;
}

/** Whether a contract's payments may be replaced: none invoiced, paid or refunded yet. */
export const paymentsUntouched = (payments: { status: string; invoiceNumber: string | null; invoiceUrl: string | null }[]) =>
  payments.every((payment) => payment.status === "TO_BE_PAID" && !payment.invoiceNumber && !payment.invoiceUrl);
