import type {
  AcquisitionState,
  LedgerAxis,
  Prisma,
  RoomNight,
  SalesState,
} from "generated/prisma";

import type { LockedRate, NightRecord } from "~/lib/stay-rows";
import type { InventoryAction } from "~/lib/inventory";

/**
 * How a room-night is loaded and flattened. Every derived view — the stock
 * sheet, the position grid, the exposure report — works on the same shape, so
 * none of them can disagree about what a night is.
 */

/** A night's contract, with its rate to the dollar locked at signing (doc §7). */
const lockedContract = { id: true, name: true, signedOn: true, currency: true, lockedRateMicros: true, lockedRateCurrency: true, lockedRateFor: true, lockedRateOn: true } as const;

/** The contract's locked rate, while it still matches its signing date and currency. */
function lockedRate(contract: { signedOn: Date | null; currency: string | null; lockedRateMicros: number | null; lockedRateCurrency: string | null; lockedRateFor: Date | null; lockedRateOn: Date | null } | null): LockedRate | null {
  if (!contract?.signedOn || contract.lockedRateMicros === null || !contract.lockedRateFor || !contract.lockedRateOn) return null;
  if (contract.lockedRateCurrency !== contract.currency || contract.lockedRateFor.getTime() !== contract.signedOn.getTime()) return null;
  return { currency: contract.lockedRateCurrency!, perUsd: contract.lockedRateMicros / 1_000_000, rateOn: contract.lockedRateOn };
}

/** Everything the stock sheet and the position grid need about a night. */
export const nightInclude = {
  client: { select: { id: true, name: true, shortName: true } },
  acquisitionContract: { select: lockedContract },
  salesContract: { select: lockedContract },
  acquisitionOwner: { select: { name: true, email: true } },
  salesOwner: { select: { name: true, email: true } },
  requests: {
    include: { client: { select: { id: true, name: true, shortName: true } } },
  },
  slot: {
    include: {
      category: {
        include: { property: { select: { id: true, name: true } } },
      },
    },
  },
} as const;

export type LoadedNight = Prisma.RoomNightGetPayload<{ include: typeof nightInclude }>;

const person = (user: { name: string | null; email: string | null } | null) =>
  user?.name ?? user?.email ?? null;

const clientLabel = (client: { name: string; shortName: string | null } | null) =>
  client ? (client.shortName ?? client.name) : null;

/**
 * The single figure exposure/financials estimate from when a category only
 * carries an indicative range, not a negotiated rate: the midpoint, or
 * whichever bound is known when only one is (doc §3.2, §3.3, §5.2, §7).
 */
function midpoint(min: number | null, max: number | null): number | null {
  if (min === null) return max;
  if (max === null) return min;
  return Math.round((min + max) / 2);
}

/** The database row, flattened into the shape the derived views work on. */
export function flatten(night: LoadedNight): NightRecord {
  return {
    id: night.id,
    date: night.date,

    slotId: night.slotId,
    slotNumber: night.slot.slotNumber,
    categoryId: night.slot.categoryId,
    categoryName: night.slot.category.name,
    categorySortOrder: night.slot.category.sortOrder,
    indicativePriceCents: midpoint(
      night.slot.category.indicativePriceMinCents,
      night.slot.category.indicativePriceMaxCents,
    ),
    indicativeCurrency: night.slot.category.currency,
    propertyId: night.slot.category.property.id,
    propertyName: night.slot.category.property.name,

    acquisitionState: night.acquisitionState,
    supplierRef: night.supplierRef,
    optionExpiry: night.optionExpiry,
    buyPriceCents: night.buyPriceCents,
    buyCurrency: night.buyCurrency,
    acquisitionOwner: person(night.acquisitionOwner),
    acquisitionOwnerId: night.acquisitionOwnerId,
    acquisitionNotes: night.acquisitionNotes,
    acquisitionContractId: night.acquisitionContractId,
    acquisitionContract: night.acquisitionContract?.name ?? null,
    acquisitionRate: lockedRate(night.acquisitionContract),

    salesState: night.salesState,
    clientId: night.clientId,
    clientName: clientLabel(night.client),
    clientRef: night.clientRef,
    blockExpiry: night.blockExpiry,
    dueDate: night.dueDate,
    sellPriceCents: night.sellPriceCents,
    sellCurrency: night.sellCurrency,
    salesOwner: person(night.salesOwner),
    salesOwnerId: night.salesOwnerId,
    salesRequestId: night.salesRequestId,
    salesNotes: night.salesNotes,
    salesContractId: night.salesContractId,
    salesContract: night.salesContract?.name ?? null,
    salesRate: lockedRate(night.salesContract),

    requestedBy: night.requests.map((request) => ({
      id: request.clientId,
      name: clientLabel(request.client) ?? "Unknown client",
    })),
  };
}

/** "Hotel Carmel · King Room #5" — how a room is named to a human. */
export const describeRoom = (night: LoadedNight) =>
  `${night.slot.category.property.name} · ${night.slot.category.name} #${night.slot.slotNumber}`;

/**
 * A room-night's mutable fields exactly as they were before a change —
 * dates as ISO strings, since this is what `LedgerEntry.beforeSnapshot`
 * stores as JSON. `existed: false` means this entry brought the night into
 * being, so undoing it deletes the row rather than restoring fields.
 */
export type NightSnapshot = {
  nightId: string;
  existed: boolean;
  slotId: string;
  date: string;
  acquisitionState: AcquisitionState;
  supplierRef: string | null;
  optionExpiry: string | null;
  buyPriceCents: number | null;
  buyCurrency: string | null;
  acquisitionNotes: string | null;
  acquisitionOwnerId: string | null;
  salesState: SalesState;
  clientId: string | null;
  clientRef: string | null;
  blockExpiry: string | null;
  dueDate: string | null;
  sellPriceCents: number | null;
  sellCurrency: string | null;
  salesNotes: string | null;
  salesOwnerId: string | null;
  /** Absent in entries written before requests held nights (doc §4.11). */
  salesRequestId?: string | null;
  /** Absent in entries written before nights carried their contracts (doc §7.1). */
  acquisitionContractId?: string | null;
  salesContractId?: string | null;
};

/** Captures a night's current field values as a snapshot — call this with
 * data already fetched *before* the write that's about to happen. */
export function snapshotNight(night: RoomNight, existed = true): NightSnapshot {
  return {
    nightId: night.id,
    existed,
    slotId: night.slotId,
    date: night.date.toISOString(),
    acquisitionState: night.acquisitionState,
    supplierRef: night.supplierRef,
    optionExpiry: night.optionExpiry?.toISOString() ?? null,
    buyPriceCents: night.buyPriceCents,
    buyCurrency: night.buyCurrency,
    acquisitionNotes: night.acquisitionNotes,
    acquisitionOwnerId: night.acquisitionOwnerId,
    salesState: night.salesState,
    clientId: night.clientId,
    clientRef: night.clientRef,
    blockExpiry: night.blockExpiry?.toISOString() ?? null,
    dueDate: night.dueDate?.toISOString() ?? null,
    sellPriceCents: night.sellPriceCents,
    sellCurrency: night.sellCurrency,
    salesNotes: night.salesNotes,
    salesOwnerId: night.salesOwnerId,
    salesRequestId: night.salesRequestId,
    acquisitionContractId: night.acquisitionContractId,
    salesContractId: night.salesContractId,
  };
}

/** The inverse of `snapshotNight` — a `RoomNight` update payload restoring
 * every field a snapshot carries, dates parsed back from ISO strings. */
export function snapshotToFields(snapshot: NightSnapshot) {
  return {
    acquisitionState: snapshot.acquisitionState,
    supplierRef: snapshot.supplierRef,
    optionExpiry: snapshot.optionExpiry ? new Date(snapshot.optionExpiry) : null,
    buyPriceCents: snapshot.buyPriceCents,
    buyCurrency: snapshot.buyCurrency,
    acquisitionNotes: snapshot.acquisitionNotes,
    acquisitionOwnerId: snapshot.acquisitionOwnerId,
    salesState: snapshot.salesState,
    clientId: snapshot.clientId,
    clientRef: snapshot.clientRef,
    blockExpiry: snapshot.blockExpiry ? new Date(snapshot.blockExpiry) : null,
    dueDate: snapshot.dueDate ? new Date(snapshot.dueDate) : null,
    sellPriceCents: snapshot.sellPriceCents,
    sellCurrency: snapshot.sellCurrency,
    salesNotes: snapshot.salesNotes,
    salesOwnerId: snapshot.salesOwnerId,
    // An older entry never recorded it, so undoing one leaves it as it is.
    ...(snapshot.salesRequestId !== undefined && { salesRequestId: snapshot.salesRequestId }),
    ...(snapshot.acquisitionContractId !== undefined && { acquisitionContractId: snapshot.acquisitionContractId }),
    ...(snapshot.salesContractId !== undefined && { salesContractId: snapshot.salesContractId }),
  };
}


/**
 * Which side of the business an action belongs to. Attribute-only actions
 * belong to the axis whose attributes they change — a re-priced buy is a
 * supplier-side event even though no state moved.
 */
export function axisOf(action: InventoryAction): LedgerAxis {
  switch (action) {
    case "REQUEST":
    case "WITHDRAW_REQUEST":
      return "REQUEST";
    case "START_NEGOTIATION":
    case "TAKE_OPTION":
    case "BUY":
    case "ABANDON":
    case "RELEASE":
    case "EXTEND_OPTION":
    case "REPRICE_BUY":
    case "REASSIGN_ACQUISITION_OWNER":
    case "UPDATE_SUPPLIER_DETAILS":
      return "ACQUISITION";
    default:
      return "SALES";
  }
}
