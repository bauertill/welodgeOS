import type { CancellationKind, ContractParty, PaymentStatus } from "generated/prisma";

/**
 * The words for contracts, payments and cancellation deadlines (doc §7.1),
 * said once so every screen agrees.
 */

export const partyLabels: Record<ContractParty, string> = {
  SUPPLIER: "Supplier",
  CLIENT: "Client",
};

export const paymentStatusLabels: Record<PaymentStatus, string> = {
  TO_BE_PAID: "To be paid",
  INVOICE_REQUESTED: "Invoice requested",
  INVOICE_RECEIVED: "Invoice received",
  INVOICE_ISSUED: "Invoice issued",
  PAID: "Paid",
  REFUND: "Refund",
};

/**
 * The statuses a payment moves through, per side: a supplier invoices us, and
 * we ask for that invoice; we invoice a client.
 */
export const paymentStatusOrder: Record<ContractParty, PaymentStatus[]> = {
  SUPPLIER: ["TO_BE_PAID", "INVOICE_REQUESTED", "INVOICE_RECEIVED", "PAID", "REFUND"],
  CLIENT: ["TO_BE_PAID", "INVOICE_ISSUED", "PAID", "REFUND"],
};

/** Settled: nothing left to chase. */
export const isSettled = (status: PaymentStatus) => status === "PAID" || status === "REFUND";

export const paymentStatusStyles: Record<PaymentStatus, string> = {
  TO_BE_PAID: "bg-[#e6f0fb] text-[#1d5fa8]",
  INVOICE_REQUESTED: "bg-brand-50 text-brand-800",
  INVOICE_RECEIVED: "bg-[#fde8ec] text-[#a3243d]",
  INVOICE_ISSUED: "bg-brand-50 text-brand-800",
  PAID: "bg-[#e3f8ee] text-[#0a7a47]",
  REFUND: "bg-ink-50 text-ink-700",
};

export const cancellationKindLabels: Record<CancellationKind, string> = {
  ATTRITION: "Attrition",
  RELEASE: "Release",
  CLIENT_CANCELLATION: "Client cancellation",
  OTHER: "Other",
};

export const cancellationKindHints: Record<CancellationKind, string> = {
  ATTRITION: "We may reduce the rooms or nights by an agreed share, without paying for them.",
  RELEASE: "We may hand rooms back, or an exclusivity lapses.",
  CLIENT_CANCELLATION: "The client may cancel, free or for a fee.",
  OTHER: "Anything else the contract lets go by a date.",
};

/** The kinds that belong on each side of a contract. */
export const cancellationKindOrder: Record<ContractParty, CancellationKind[]> = {
  SUPPLIER: ["ATTRITION", "RELEASE", "OTHER"],
  CLIENT: ["CLIENT_CANCELLATION", "OTHER"],
};

/** "20%" from 2000 — shares are kept in hundredths of a percent. */
export const percent = (basisPoints: number | null) =>
  basisPoints === null ? null : `${Number((basisPoints / 100).toFixed(2))}%`;

/**
 * What a payment comes to: its set amount, or its share of the contract's
 * total. Worked out when read, never stored, so changing the total changes
 * every share with it (doc §7.1).
 */
export function paymentAmount(
  payment: { percentBasisPoints: number | null; amountCents: number | null; plusTaxes?: boolean },
  contract: { totalCents: number | null; taxCents?: number | null },
): number | null {
  // "30% + tax 100%": a payment can also take all of the contract's taxes (doc §7.1).
  const taxes = payment.plusTaxes ? (contract.taxCents ?? 0) : 0;
  if (payment.amountCents !== null) return payment.amountCents + taxes;
  if (payment.percentBasisPoints === null || contract.totalCents === null) return null;
  return Math.round((contract.totalCents * payment.percentBasisPoints) / 10_000) + taxes;
}

/** What the payable total is: the rooms and, when there are any, the taxes on top. */
export const withTaxes = (contract: { totalCents: number | null; taxCents?: number | null }) =>
  contract.totalCents === null ? null : contract.totalCents + (contract.taxCents ?? 0);

type PaymentForTotal = { percentBasisPoints: number | null; amountCents: number | null; plusTaxes?: boolean; deposit?: boolean };

/**
 * Whether the payments add up to what the contract is worth (the team, 2026-12-16: "it would be
 * better if there is another way to keep the same total contract value with the total payment
 * amount to avoid potential mistakes"): every payment but the deposits, as amounts — shares of
 * the total and set amounts alike — against the total and its taxes. `gap` is what is left to
 * schedule: more than nothing is short, less is too much. Null when it cannot be told: no total.
 */
export function paymentsAgainstTotal(contract: { totalCents: number | null; taxCents?: number | null }, payments: PaymentForTotal[]) {
  const payable = withTaxes(contract);
  if (payable === null) return null;
  const counted = payments.filter((payment) => !payment.deposit);
  const amounts = counted.map((payment) => paymentAmount(payment, contract));
  if (amounts.some((amount) => amount === null)) return null;
  const scheduled = amounts.reduce<number>((sum, amount) => sum + amount!, 0);
  const deposits = payments.filter((payment) => payment.deposit).reduce((sum, payment) => sum + (paymentAmount(payment, contract) ?? 0), 0);
  // Each share is rounded to the cent: a cent a payment either way is not a difference.
  const gap = payable - scheduled;
  return { payable, scheduled, deposits, gap: Math.abs(gap) <= counted.length ? 0 : gap };
}

/**
 * What a contract is still missing: its payment terms, and its cancellation
 * terms — unless it has been said that there are none. A contract missing
 * either is flagged until it is complete (doc §7.1). With its payments given,
 * also payments that do not add up to its total (2026-12-16).
 */
export function missingTerms(contract: {
  documentUrl: string | null;
  totalCents: number | null;
  taxCents?: number | null;
  noCancellationTerms: boolean;
  _count: { payments: number; cancellations: number };
  payments?: PaymentForTotal[];
  /** The agreement's rooms and nights against the stock sheet, where they were written down. */
  agreement?: { matches: boolean } | null;
}) {
  const missing: string[] = [];
  if (contract.totalCents === null) missing.push("its total");
  if (contract._count.payments === 0) missing.push("payment terms");
  else if (contract.payments && (paymentsAgainstTotal(contract, contract.payments)?.gap ?? 0) !== 0) missing.push("payments that add up to its total");
  if (contract._count.cancellations === 0 && !contract.noCancellationTerms) missing.push("cancellation terms");
  if (contract.agreement && !contract.agreement.matches) missing.push("a stock sheet that matches the agreement");
  if (!contract.documentUrl) missing.push("the signed PDF");
  return missing;
}

/**
 * Where a contract lives: its page is under its event (doc §7.1). Shown from
 * the hotel's page or the client's sales request while the event's Contracts
 * tab is hidden.
 */
export const contractHref = (eventId: string, contractId: string) => `/events/${eventId}/contracts/${contractId}`;
export const newContractHref = (eventId: string, query = "") => `/events/${eventId}/contracts/new${query}`;

/** Where a contract's page goes back to: the hotel's page, the sales request, or the event. */
export function contractBack(contract: {
  event: { id: string; name: string };
  property: { id: string; name: string } | null;
  contractor?: { id: string; name: string } | null;
  salesRequest: { id: string } | null;
  client: { name: string } | null;
}) {
  if (contract.contractor) return { href: `/contractors/${contract.contractor.id}`, label: contract.contractor.name };
  if (contract.property) {
    return { href: `/properties/${contract.property.id}?back=${encodeURIComponent(`/events/${contract.event.id}`)}#contracts`, label: contract.property.name };
  }
  if (contract.salesRequest) return { href: `/sales/${contract.salesRequest.id}`, label: `${contract.client?.name ?? "The"} sales request` };
  return { href: `/events/${contract.event.id}`, label: contract.event.name };
}

/**
 * Deadline reminders (doc §7.1, 2026-11-20): how many days before each payment
 * and cancellation deadline the contract's account manager is emailed — the
 * defaults, as the contract form offers them.
 */
export const REMINDER_PRESETS = [
  { days: 30, label: "1 month before" },
  { days: 7, label: "1 week before" },
  { days: 0, label: "On the day" },
] as const;

/** "1 month, 1 week and on the day" — how a contract's reminder days read. */
export function reminderWords(days: number[]) {
  const before = [...new Set(days)]
    .filter((n) => n > 0)
    .sort((a, b) => b - a)
    .map((n) => (n === 30 ? "1 month" : n === 7 ? "1 week" : n === 1 ? "1 day" : `${n} days`));
  const list = before.length > 1 ? `${before.slice(0, -1).join(", ")} and ${before[before.length - 1]}` : (before[0] ?? "");
  const onTheDay = days.includes(0);
  if (!list) return onTheDay ? "on the day" : "";
  return `${list} before${onTheDay ? ", and on the day" : ""}`;
}

/** A night a contract holds, for counting what a cut-off lets go: its room and that room's type. */
export type HeldNight = { slotId: string; roomType: string };

const typeKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * What a cancellation cut-off lets go, in numbers (the team, 2026-12-15: "it would be helpful
 * to see the actual numbers, how many units or room-nights can be cancelled"). Its share of
 * what the contract holds — bought, for a supplier; sold, for a client — counted in room-nights
 * and in rooms, each rounded down, as contracts round ("rounded down to the nearest whole
 * room"). When the cut-off names a room type that matches the contract's, only that type
 * counts; a name that matches none counts every room, and says so. Null without a share.
 */
export function cancellableAmount(nights: HeldNight[], percentBasisPoints: number | null, roomType: string | null, agreedQuantity: number | null = null) {
  if ((percentBasisPoints == null && agreedQuantity == null) || nights.length === 0) return null;
  let held = nights;
  let typeMatched: boolean | null = null;
  if (roomType?.trim()) {
    const wanted = typeKey(roomType);
    const same = nights.filter((night) => {
      const have = typeKey(night.roomType);
      return have !== "" && (have.includes(wanted) || wanted.includes(have));
    });
    typeMatched = same.length > 0;
    if (typeMatched) held = same;
  }
  const heldRooms = new Set(held.map((night) => night.slotId)).size;
  return {
    heldNights: held.length,
    heldRooms,
    // The share of what is held, rounded down; the agreement's own number is shown beside it.
    nights: percentBasisPoints == null ? null : Math.floor((held.length * percentBasisPoints) / 10_000),
    rooms: percentBasisPoints == null ? null : Math.floor((heldRooms * percentBasisPoints) / 10_000),
    typeMatched,
  };
}

/** Every property a supplier contract covers: its own, then the same provider's others it also covers (doc §7.1). */
export const coveredIds = (contract: { propertyId: string | null; alsoCovers?: { id: string }[] }) =>
  [contract.propertyId, ...(contract.alsoCovers ?? []).map((property) => property.id)].filter((id): id is string => Boolean(id));
