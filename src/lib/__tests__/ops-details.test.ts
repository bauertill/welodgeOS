import { describe, expect, it } from "vitest";

import { checklistIdFor, costWords, goesOnChecklist, opsDetailSummary, opsDetailWords } from "~/lib/ops-details";

describe("ops details: what is included (doc §6.15)", () => {
  it("reads a line as ops read it", () => {
    expect(opsDetailWords({ item: "Washing machine", quantity: 2, details: "shared by the 4 apartments" })).toBe("Washing machine × 2 — shared by the 4 apartments");
    expect(opsDetailWords({ item: "Wi-Fi", quantity: null, details: null })).toBe("Wi-Fi");
  });

  it("says an extra's cost, and nothing without one", () => {
    expect(costWords({ costCents: 2500, currency: "USD", costPer: "per clean" })).toMatch(/25\.00 per clean$/);
    expect(costWords({ costCents: null, currency: "USD", costPer: "per clean" })).toBeNull();
  });

  it("puts only what is in the units on the checklist, once", () => {
    expect(goesOnChecklist("IN_UNIT")).toBe(true);
    expect(goesOnChecklist("SHARED")).toBe(true);
    expect(goesOnChecklist("INCLUDED")).toBe(false);
    expect(goesOnChecklist("EXTRA")).toBe(false);
    expect(checklistIdFor("abc")).toBe(checklistIdFor("abc"));
    expect(checklistIdFor("x".repeat(60)).length).toBeLessThanOrEqual(40);
  });

  it("records the whole line in the history", () => {
    expect(
      opsDetailSummary({ kind: "INCLUDED", item: "Cleaning", details: "Twice weekly", quantity: null, costCents: null, currency: null, costPer: null, source: "MEETING", agreedOn: null, toDecide: false }),
    ).toBe("Included in the rate · Cleaning — Twice weekly · Agreed in a meeting");
  });
});
