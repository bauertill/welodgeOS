import { describe, expect, it } from "vitest";

import { offerOptions, optionsProblem, optionTitle } from "~/lib/offers";

// Kintetsu, LA28, 3–31 Jul 2028 (28 nights) — the owner's worked case, 2026-12-18.
const landfair = { propertyId: "landfair", propertyName: "515 Landfair", rooms: 1, nights: 28, rateCents: 333_000, fixed: true };
const wilshire = { propertyId: "wilshire", propertyName: "10600 Wilshire", rooms: 3, nights: 28, rateCents: 60_000 };
const ashton = { propertyId: "ashton", propertyName: "10773 Ashton", rooms: 1, nights: 28, rateCents: 130_000 };

describe("an offer with fixed lines and options (2026-12-18)", () => {
  it("adds the fixed lines to every option's total", () => {
    const options = offerOptions([landfair, wilshire, ashton], [], { wilshire: "Wilshire" });
    expect(options.fixedCents).toBe(9_324_000);
    expect(options.map((option) => [option.letter, option.subtotalCents, option.totalCents])).toEqual([
      ["A", 5_040_000, 14_364_000],
      ["B", 3_640_000, 12_964_000],
    ]);
    // 4 × 25%: A US$ 35,910 and B US$ 32,410 per instalment.
    expect(options.map((option) => Math.round((option.totalCents * 2500) / 10_000))).toEqual([3_591_000, 3_241_000]);
    expect(options.map(optionTitle)).toEqual(["Option A: Wilshire", "Option B"]);
  });

  it("puts an extra in every option, or in one only", () => {
    const parking = { quantity: 1, per: "NIGHT" as const, fromDate: new Date("2028-07-03"), untilDate: new Date("2028-07-31"), rateCents: 1_000 };
    const options = offerOptions([landfair, wilshire, ashton], [parking, { ...parking, optionPropertyId: "ashton" }]);
    expect(options.map((option) => option.totalCents)).toEqual([14_364_000 + 28_000, 12_964_000 + 56_000]);
  });

  it("refuses a property both fixed and optional, and fewer than two options", () => {
    expect(optionsProblem([landfair, wilshire, { ...landfair, fixed: false }])).toMatch(/515 Landfair is both fixed and optional/);
    expect(optionsProblem([landfair, wilshire])).toMatch(/at least two/);
    expect(optionsProblem([landfair, wilshire, ashton])).toBeNull();
  });
});
