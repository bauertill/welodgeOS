import { describe, expect, it } from "vitest";

import { missingTerms, paymentsAgainstTotal } from "~/lib/finance";

// The Moxie agreement (2026-12-16): 20%, 20%, 30%, 30% of US$ 331,500, and a US$ 50,000 deposit on top.
const moxie = { totalCents: 33_150_000, taxCents: null };
const pct = (bp: number) => ({ percentBasisPoints: bp, amountCents: null });

describe("payments against the contract total (doc §7.1)", () => {
  it("adds up when the deposit is ticked as one", () => {
    const check = paymentsAgainstTotal(moxie, [pct(2000), pct(2000), pct(3000), pct(3000), { percentBasisPoints: null, amountCents: 5_000_000, deposit: true }]);
    expect(check).toEqual({ payable: 33_150_000, scheduled: 33_150_000, deposits: 5_000_000, gap: 0 });
  });

  it("says what is short when a payment is missing or the deposit counted as one", () => {
    const check = paymentsAgainstTotal(moxie, [pct(2000), pct(2000), pct(3000), { percentBasisPoints: null, amountCents: 5_000_000 }]);
    expect(check?.gap).toBe(33_150_000 - 23_205_000 - 5_000_000);
  });

  it("counts the taxes into the total, and a payment that takes them", () => {
    const taxed = { totalCents: 100_000, taxCents: 10_000 };
    expect(paymentsAgainstTotal(taxed, [pct(5000), pct(5000)])?.gap).toBe(10_000);
    expect(paymentsAgainstTotal(taxed, [pct(5000), { ...pct(5000), plusTaxes: true }])?.gap).toBe(0);
  });

  it("flags a contract whose payments do not add up", () => {
    const base = { documentUrl: "x", totalCents: 100_000, noCancellationTerms: true, _count: { payments: 1, cancellations: 0 } };
    expect(missingTerms({ ...base, payments: [pct(7000)] })).toEqual(["payments that add up to its total"]);
    expect(missingTerms({ ...base, payments: [pct(10_000)] })).toEqual([]);
  });

  it("forgives a cent of rounding per payment", () => {
    expect(paymentsAgainstTotal({ totalCents: 100_001 }, [pct(3333), pct(3333), pct(3334)])?.gap).toBe(0);
  });
});
