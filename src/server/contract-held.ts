import type { PrismaClient } from "generated/prisma";

import { coveredIds, type HeldNight } from "~/lib/finance";

type Db = Pick<PrismaClient, "roomNight">;

export type HeldContract = {
  id: string;
  party: "SUPPLIER" | "CLIENT" | string;
  eventId: string;
  propertyId: string | null;
  alsoCovers?: { id: string }[];
  salesRequestId: string | null;
};

/**
 * What each contract holds on the stock sheet (doc §7.1): the nights bought under a supplier
 * contract, sold under a client one. Parking spaces are not rooms (§3.9) and are left out. Rooms
 * bought or sold before contracts were tied to them have no contract on the night: a contract
 * with none of its own counts the untied ones of its hotels at that event (supplier), or of its
 * sales request (client) — `untied` says which, so a page can say so.
 */
export async function heldUnderContracts(db: Db, contracts: HeldContract[]) {
  const held = new Map<string, HeldNight[]>();
  const untied = new Set<string>();
  if (!contracts.length) return { held, untied };
  const supplierIds = contracts.filter((contract) => contract.party === "SUPPLIER").map((contract) => contract.id);
  const clientIds = contracts.filter((contract) => contract.party === "CLIENT").map((contract) => contract.id);
  const slot = { select: { category: { select: { name: true } } } };
  const rooms = { category: { kind: { not: "PARKING" as const } } };
  const [bought, sold] = await Promise.all([
    supplierIds.length
      ? db.roomNight.findMany({ where: { acquisitionContractId: { in: supplierIds }, acquisitionState: "BOUGHT", slot: rooms }, select: { acquisitionContractId: true, slotId: true, slot } })
      : [],
    clientIds.length ? db.roomNight.findMany({ where: { salesContractId: { in: clientIds }, salesState: "SOLD", slot: rooms }, select: { salesContractId: true, slotId: true, slot } }) : [],
  ]);
  const add = (contractId: string | null, night: { slotId: string; slot: { category: { name: string } } }) => {
    if (!contractId) return;
    const list = held.get(contractId) ?? [];
    list.push({ slotId: night.slotId, roomType: night.slot.category.name });
    held.set(contractId, list);
  };
  for (const night of bought) add(night.acquisitionContractId, night);
  for (const night of sold) add(night.salesContractId, night);
  await Promise.all(
    contracts
      .filter((contract) => !held.has(contract.id))
      .map(async (contract) => {
        const where =
          contract.party === "SUPPLIER"
            ? contract.propertyId && {
                eventId: contract.eventId,
                acquisitionState: "BOUGHT" as const,
                acquisitionContractId: null,
                slot: { category: { propertyId: { in: coveredIds(contract) }, kind: { not: "PARKING" as const } } },
              }
            : contract.salesRequestId && { salesRequestId: contract.salesRequestId, salesState: "SOLD" as const, salesContractId: null, slot: rooms };
        if (!where) return;
        const nights = await db.roomNight.findMany({ where, select: { slotId: true, slot } });
        if (nights.length === 0) return;
        untied.add(contract.id);
        for (const night of nights) add(contract.id, night);
      }),
  );
  return { held, untied };
}

/**
 * Whether the stock sheet holds what the signed agreement says (the team, 2026-12-16: "we need to
 * come up with some ideas to avoid a discrepancy between what's on the agreement and what's on the
 * OS"): the rooms or units and the room-nights written on the contract against those held under
 * it. Null when nothing was written, so nothing is checked.
 */
export function agreementCheck(agreed: { agreedUnits: number | null; agreedNights: number | null }, nights: HeldNight[] | undefined) {
  if (agreed.agreedUnits === null && agreed.agreedNights === null) return null;
  const units = new Set((nights ?? []).map((night) => night.slotId)).size;
  const held = { units, nights: nights?.length ?? 0 };
  const matches = (agreed.agreedUnits === null || agreed.agreedUnits === held.units) && (agreed.agreedNights === null || agreed.agreedNights === held.nights);
  return { agreedUnits: agreed.agreedUnits, agreedNights: agreed.agreedNights, ...held, matches };
}
