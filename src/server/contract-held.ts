import type { PrismaClient } from "generated/prisma";

import { coveredIds, type HeldNight } from "~/lib/finance";

type Db = Pick<PrismaClient, "roomNight" | "contract">;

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
 * bought or sold with no contract chosen have none on the night: a supplier contract counts, with
 * its own, the untied ones of the hotels only it covers at that event; a client contract with none
 * of its own counts its sales request's — `untied` says which, so a page can say so.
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
  // One agreement for several properties shares its terms (the team, 2026-12-17: "We signed one
  // agreement for 2 properties and therefore they share cancellation terms"): a property's rooms
  // bought with no contract chosen count under the one supplier contract covering it at the
  // event — even when the contract's other property has its rooms tied. A property two supplier
  // contracts cover is left alone: which one its untied rooms are under cannot be told.
  const events = [...new Set(contracts.filter((contract) => contract.party === "SUPPLIER").map((contract) => contract.eventId))];
  const coverers = new Map<string, number>();
  if (events.length) {
    const all = await db.contract.findMany({ where: { eventId: { in: events }, party: "SUPPLIER" }, select: { eventId: true, propertyId: true, alsoCovers: { select: { id: true } } } });
    for (const one of all) for (const id of coveredIds(one)) coverers.set(`${one.eventId}|${id}`, (coverers.get(`${one.eventId}|${id}`) ?? 0) + 1);
  }
  await Promise.all(
    contracts
      .filter((contract) => contract.party === "SUPPLIER" || !held.has(contract.id))
      .map(async (contract) => {
        const onlyHere = coveredIds(contract).filter((id) => (coverers.get(`${contract.eventId}|${id}`) ?? 1) === 1);
        const where =
          contract.party === "SUPPLIER"
            ? onlyHere.length > 0 && {
                eventId: contract.eventId,
                acquisitionState: "BOUGHT" as const,
                acquisitionContractId: null,
                slot: { category: { propertyId: { in: onlyHere }, kind: { not: "PARKING" as const } } },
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
