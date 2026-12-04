import { describe, expect, it } from "vitest";

import { dueReminder, HOLD_REMINDER_DAYS } from "~/lib/position";
import { deadlines } from "~/lib/reporting";
import type { NightRecord } from "~/lib/stay-rows";

const today = new Date("2028-06-01T00:00:00Z");
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

function night(over: Partial<NightRecord>): NightRecord {
  return {
    id: Math.random().toString(36).slice(2),
    date: day("2028-07-10"),
    slotId: "slot-1",
    slotNumber: 1,
    categoryId: "cat-1",
    categoryName: "Double",
    categorySortOrder: 0,
    indicativePriceCents: null,
    indicativeCurrency: "EUR",
    propertyId: "hotel-1",
    propertyName: "Hotel One",
    acquisitionState: "NONE",
    supplierRef: null,
    optionExpiry: null,
    buyPriceCents: null,
    buyCurrency: null,
    acquisitionOwner: null,
    acquisitionOwnerId: null,
    acquisitionNotes: null,
    acquisitionContractId: null,
    acquisitionContract: null,
    salesState: "NONE",
    clientId: null,
    clientName: null,
    clientRef: null,
    blockExpiry: null,
    dueDate: null,
    sellPriceCents: null,
    sellCurrency: null,
    salesOwner: null,
    salesOwnerId: null,
    salesRequestId: null,
    salesNotes: null,
    salesContractId: null,
    salesContract: null,
    requestedBy: [],
    ...over,
  };
}

describe("when a deadline's owner is emailed (Deadlines reworked: 30d, 7d, 24h)", () => {
  const at = (left: number) => dueReminder(HOLD_REMINDER_DAYS, left);
  it("emails a month, a week and a day before", () => {
    expect(at(30)).toBe(30);
    expect(at(7)).toBe(7);
    expect(at(1)).toBe(1);
  });
  it("between two, the nearest one reached — so a late deadline is reminded once, not three times", () => {
    expect(at(31)).toBeNull();
    expect(at(20)).toBe(30);
    expect(at(5)).toBe(7);
    expect(at(0)).toBe(1);
  });
  it("never once the deadline has passed", () => {
    expect(at(-1)).toBeNull();
  });
});

describe("whose deadline it is (doc §4.6, §4.7)", () => {
  it("an option belongs to the rep with the hotel, a client's deadline to the rep with the client", () => {
    const rows = deadlines(
      [
        night({ slotId: "a", acquisitionState: "OPTION", optionExpiry: day("2028-06-08"), acquisitionOwnerId: "hotel-rep", salesOwnerId: "client-rep" }),
        night({ slotId: "b", salesState: "BLOCKED", clientId: "c1", clientName: "Acme", blockExpiry: day("2028-06-08"), acquisitionOwnerId: "hotel-rep", salesOwnerId: "client-rep", salesRequestId: "req-1" }),
      ],
      today,
    );
    const option = rows.find((row) => row.kind === "option")!;
    const block = rows.find((row) => row.kind === "block")!;
    expect(option.ownerIds).toEqual(["hotel-rep"]);
    expect(option.salesRequestIds).toEqual([]);
    expect(block.ownerIds).toEqual(["client-rep"]);
    expect(block.clientId).toBe("c1");
    expect(block.salesRequestIds).toEqual(["req-1"]);
  });
  it("one deadline for many rooms is one row, with everyone named on its nights", () => {
    const rows = deadlines(
      [
        night({ slotId: "a", acquisitionState: "OPTION", optionExpiry: day("2028-06-08"), acquisitionOwnerId: "rep-1" }),
        night({ slotId: "a", date: day("2028-07-11"), acquisitionState: "OPTION", optionExpiry: day("2028-06-08"), acquisitionOwnerId: "rep-1" }),
        night({ slotId: "b", acquisitionState: "OPTION", optionExpiry: day("2028-06-08"), acquisitionOwnerId: "rep-2" }),
        night({ slotId: "c", acquisitionState: "OPTION", optionExpiry: day("2028-06-08") }),
      ],
      today,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.rooms).toBe(3);
    expect(rows[0]!.nights).toBe(4);
    expect(rows[0]!.ownerIds.sort()).toEqual(["rep-1", "rep-2"]);
  });
});
