import { describe, expect, it } from "vitest";

import { heldUnderContracts } from "~/server/contract-held";

type Night = { slotId: string; propertyId: string; contractId: string | null };
const room = (night: Night) => ({ slotId: night.slotId, acquisitionContractId: night.contractId, slot: { category: { name: "Apartment" } } });

// A stand-in for the database: Moxie's one agreement covers Portland (rooms tied) and Orchard (rooms bought with none).
const fake = (nights: Night[], contracts: { eventId: string; propertyId: string; alsoCovers: { id: string }[] }[]) =>
  ({
    contract: { findMany: async () => contracts },
    roomNight: {
      findMany: async ({ where }: { where: { acquisitionContractId?: null | { in: string[] }; slot?: { category: { propertyId?: { in: string[] } } } } }) => {
        if (where.acquisitionContractId && "in" in where.acquisitionContractId) {
          const ids = where.acquisitionContractId.in;
          return nights.filter((night) => night.contractId && ids.includes(night.contractId)).map(room);
        }
        const at = where.slot?.category.propertyId?.in ?? [];
        return nights.filter((night) => night.contractId === null && at.includes(night.propertyId)).map(room);
      },
    },
  }) as never;

const nights = (count: number, propertyId: string, contractId: string | null) =>
  Array.from({ length: count }, (_, i) => ({ slotId: `${propertyId}-${i % 7}`, propertyId, contractId }));
const moxie = { id: "c1", party: "SUPPLIER", eventId: "la28", propertyId: "portland", alsoCovers: [{ id: "orchard" }], salesRequestId: null };

describe("one agreement for two properties (the team, 2026-12-17)", () => {
  it("counts the second property's untied rooms with the first's tied ones", async () => {
    const db = fake([...nights(450, "portland", "c1"), ...nights(210, "orchard", null)], [{ eventId: "la28", propertyId: "portland", alsoCovers: [{ id: "orchard" }] }]);
    const { held, untied } = await heldUnderContracts(db, [moxie]);
    expect(held.get("c1")).toHaveLength(660);
    expect(untied.has("c1")).toBe(true);
  });

  it("leaves untied rooms alone where two supplier contracts cover the property", async () => {
    const db = fake(
      [...nights(450, "portland", "c1"), ...nights(210, "orchard", null)],
      [
        { eventId: "la28", propertyId: "portland", alsoCovers: [{ id: "orchard" }] },
        { eventId: "la28", propertyId: "orchard", alsoCovers: [] },
      ],
    );
    const { held, untied } = await heldUnderContracts(db, [moxie]);
    expect(held.get("c1")).toHaveLength(450);
    expect(untied.has("c1")).toBe(false);
  });
});
