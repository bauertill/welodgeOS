import { describe, expect, it } from "vitest";

import { paymentsUntouched, termDifferences, type HeldTerms, type SignedTerms } from "~/lib/signed-terms";

const d = (key: string) => new Date(`${key}T00:00:00Z`);

// The Paramount agreement (2026-12-15): the offer said 10 Dec, the signed PDF 19 Dec, and 7.2 was added by hand.
const held: HeldTerms = {
  signedOn: d("2026-12-15"),
  totalCents: 29070200,
  payments: [
    { description: "On signature", dueOn: d("2026-12-15"), percentBasisPoints: 2500, amountCents: null },
    { description: "Payment 2", dueOn: d("2027-01-30"), percentBasisPoints: 5000, amountCents: null },
    { description: "Payment 3", dueOn: d("2027-04-10"), percentBasisPoints: 2500, amountCents: null },
  ],
  cancellations: [{ kind: "CLIENT_CANCELLATION", cutoffOn: d("2026-12-10"), percentBasisPoints: null, feeBasisPoints: 0 }],
};

const read: SignedTerms = {
  payments: [
    { description: "On signature", onSignature: true, dueOn: null, percent: 25, amount: null, clause: "6.1" },
    { description: "Second payment", onSignature: false, dueOn: "2027-01-30", percent: 50, amount: null, clause: "6.2" },
    { description: "Third payment", onSignature: false, dueOn: "2027-04-10", percent: 25, amount: null, clause: "6.3" },
  ],
  cancellations: [
    { kind: "ATTRITION", cutoffOn: "2026-12-19", percent: 10, feePercent: null, appliesTo: null, roomType: null, remarks: "Up to 10% of total room nights may be reduced without penalty", clause: "7.1" },
    { kind: "CLIENT_CANCELLATION", cutoffOn: "2026-12-19", percent: null, feePercent: 15, appliesTo: null, roomType: null, remarks: "Only if We Lodge resells the rooms at the same rates", clause: "7.2" },
  ],
  noCancellation: false,
  total: null,
  currency: null,
  doubts: [],
};

describe("signed PDF against the contract (doc §7.1)", () => {
  it("finds no difference in matching payments, on signature included", () => {
    expect(termDifferences({ ...held, cancellations: [] }, { ...read, cancellations: [] })).toEqual([]);
  });

  it("names the cancellation differences of a hand-corrected agreement", () => {
    const out = termDifferences(held, read);
    expect(out.some((line) => line.includes("the PDF has 2 lines, the contract 1"))).toBe(true);
    expect(out.some((line) => line.includes("clause 7.1") && line.includes("19 Dec 2026") && line.includes("10 Dec 2026"))).toBe(true);
    expect(out.some((line) => line.includes("clause 7.1") && line.includes("reduction"))).toBe(true);
    expect(out.some((line) => line.includes("clause 7.2") && line.includes("not on the contract"))).toBe(true);
    expect(out.every((line) => !line.startsWith("Payment"))).toBe(true);
  });

  it("lets payments be replaced only before any is invoiced or paid", () => {
    expect(paymentsUntouched([{ status: "TO_BE_PAID", invoiceNumber: null, invoiceUrl: null }])).toBe(true);
    expect(paymentsUntouched([{ status: "TO_BE_PAID", invoiceNumber: "R0012", invoiceUrl: null }])).toBe(false);
    expect(paymentsUntouched([{ status: "PAID", invoiceNumber: null, invoiceUrl: null }])).toBe(false);
  });
});
