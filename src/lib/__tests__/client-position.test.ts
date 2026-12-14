import { describe, expect, it } from "vitest";


import { clientPositions } from "~/lib/reporting";
import type { NightRecord } from "~/lib/stay-rows";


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

describe("each client's nights and margin (Position tab, the owner 2026-12-14)", () => {
  it("counts sold and blocked nights, keeps realised and pipeline margin apart", () => {
    const bbc = { clientId: "bbc", clientName: "BBC" };
    const rows = clientPositions([
      // Bought at 300, sold at 400: realised margin 100.
      night({ ...bbc, acquisitionState: "BOUGHT", buyPriceCents: 30000, buyCurrency: "USD", salesState: "SOLD", sellPriceCents: 40000, sellCurrency: "USD" }),
      night({ ...bbc, acquisitionState: "BOUGHT", buyPriceCents: 30000, buyCurrency: "USD", salesState: "SOLD", sellPriceCents: 40000, sellCurrency: "USD" }),
      // Sold, on option at 350: pipeline margin 50, a short night.
      night({ ...bbc, acquisitionState: "OPTION", buyPriceCents: 35000, buyCurrency: "USD", salesState: "SOLD", sellPriceCents: 40000, sellCurrency: "USD" }),
      // Sold, no buying price: unpriced.
      night({ ...bbc, salesState: "SOLD", sellPriceCents: 40000, sellCurrency: "USD" }),
      // Blocked only.
      night({ ...bbc, salesState: "BLOCKED" }),
      night({ clientId: "zdf", clientName: "ZDF", salesState: "BLOCKED" }),
      // Nobody's.
      night({ acquisitionState: "BOUGHT", buyPriceCents: 30000, buyCurrency: "USD" }),
    ]);
    expect(rows.map((row) => row.clientName)).toEqual(["BBC", "ZDF"]);
    const [b] = rows;
    expect(b).toMatchObject({ soldNights: 4, soldAndBought: 2, blockedNights: 1, unpriced: 1 });
    expect(b!.revenue).toEqual([{ currency: "USD", cents: 160000 }]);
    expect(b!.realisedMargin).toEqual([{ currency: "USD", cents: 20000 }]);
    expect(b!.pipelineMargin).toEqual([{ currency: "USD", cents: 5000 }]);
    expect(b!.realisedPercent).toBeCloseTo(0.25);
  });
});
