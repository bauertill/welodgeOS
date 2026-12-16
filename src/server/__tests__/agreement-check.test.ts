import { describe, expect, it } from "vitest";

import { agreementCheck } from "~/server/contract-held";

const nights = (units: number, each: number) => Array.from({ length: units * each }, (_, i) => ({ slotId: `s${i % units}`, roomType: "Apartment" }));

describe("the agreement against the stock sheet (doc §7.1)", () => {
  it("checks nothing when nothing was written down", () => {
    expect(agreementCheck({ agreedUnits: null, agreedNights: null }, nights(15, 30))).toBeNull();
  });

  it("matches when the rooms and nights are the same", () => {
    expect(agreementCheck({ agreedUnits: 15, agreedNights: 450 }, nights(15, 30))).toMatchObject({ units: 15, nights: 450, matches: true });
  });

  it("flags Moxie's 60 rooms against 15 apartments on the sheet", () => {
    expect(agreementCheck({ agreedUnits: 60, agreedNights: 450 }, nights(15, 30))).toMatchObject({ units: 15, matches: false });
  });

  it("checks only what was written", () => {
    expect(agreementCheck({ agreedUnits: null, agreedNights: 450 }, nights(15, 30))?.matches).toBe(true);
    expect(agreementCheck({ agreedUnits: null, agreedNights: 451 }, nights(15, 30))?.matches).toBe(false);
  });
});
