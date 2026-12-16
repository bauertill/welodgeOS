import { describe, expect, it } from "vitest";

import { stockAlerts } from "~/lib/stock-attention";
import type { NightRecord } from "~/lib/stay-rows";

const d = (key: string) => new Date(`${key}T00:00:00Z`);
const night = (slot: string, date: string, over: Partial<NightRecord>): NightRecord =>
  ({
    id: `${slot}-${date}`,
    date: d(date),
    slotId: slot,
    slotNumber: 1,
    categoryId: "c1",
    categoryName: "Run of house",
    categorySortOrder: 0,
    indicativePriceCents: null,
    indicativeCurrency: "USD",
    propertyId: "p1",
    propertyName: "Othon Palace",
    acquisitionState: "NONE",
    optionExpiry: null,
    salesState: "NONE",
    clientId: null,
    clientName: null,
    blockExpiry: null,
    dueDate: null,
    buyPriceCents: null,
    buyCurrency: null,
    sellPriceCents: null,
    sellCurrency: null,
    requestedBy: [],
    ...over,
  }) as NightRecord;

describe("stock-sheet alerts for the morning email (doc §2.9)", () => {
  const today = d("2026-12-16");
  it("groups a sale on a lapsing option into one critical item, and leaves clear nights out", () => {
    const sold = { acquisitionState: "OPTION" as const, optionExpiry: d("2026-12-17"), salesState: "SOLD" as const, clientId: "k", clientName: "Paramount" };
    const alerts = stockAlerts(
      [night("s1", "2027-06-24", sold), night("s1", "2027-06-25", sold), night("s2", "2027-06-24", sold), night("s3", "2027-06-24", { acquisitionState: "BOUGHT" })],
      today,
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ level: "Critical", client: "Paramount", rooms: 2, nights: 3, from: "24 Jun 2027", to: "26 Jun 2027" });
  });

  it("puts critical before warning", () => {
    const alerts = stockAlerts(
      [
        night("s1", "2027-06-24", { acquisitionState: "BOUGHT", salesState: "BLOCKED", clientId: "k", clientName: "OBS", blockExpiry: d("2026-12-01") }),
        night("s2", "2027-06-24", { salesState: "SOLD", clientId: "k2", clientName: "CNOSF" }),
      ],
      today,
    );
    expect(alerts.map((alert) => alert.level)).toEqual(["Critical", "Warning"]);
  });
});
