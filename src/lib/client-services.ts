/**
 * Services arranged for a client besides the rooms (doc §4.15, the owner 2026-12-10):
 * transfers, a meeting room, parking, catering — sold through us with a markup, or
 * arranged by us and paid by the client to the supplier directly.
 */

export type ServicePaymentKey = "THROUGH_US" | "DIRECT";
export type ServiceStatusKey = "DRAFT" | "PROPOSED" | "ACCEPTED" | "DECLINED";

export const servicePayments: { key: ServicePaymentKey; label: string; hint: string }[] = [
  { key: "THROUGH_US", label: "We sell it", hint: "The client pays us, with our markup; we pay the supplier" },
  { key: "DIRECT", label: "Client pays the supplier", hint: "We arrange it; the client pays the supplier directly, at the supplier's price" },
];
export const paymentLabel = (key: ServicePaymentKey) => servicePayments.find((one) => one.key === key)!.label;

export const serviceStatuses: { key: ServiceStatusKey; label: string; style: string }[] = [
  { key: "DRAFT", label: "Draft", style: "bg-ink-100 text-ink-700" },
  { key: "PROPOSED", label: "Proposed", style: "bg-[#e6effd] text-[#2a4f9c]" },
  { key: "ACCEPTED", label: "Accepted", style: "bg-[#dff5e8] text-[#0a7a47]" },
  { key: "DECLINED", label: "Declined", style: "bg-[#fdecec] text-[#c03654]" },
];
export const statusOf = (key: ServiceStatusKey) => serviceStatuses.find((one) => one.key === key)!;

/** A notes section of the services proposal: "Vehicles", "Included", "To book" with its points. */
export type ProposalNote = { heading: string; points: string[] };

/** Notes as stored, tidied: no empty headings or points. */
export function notesOf(value: unknown): ProposalNote[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((one) => ({
      heading: typeof one?.heading === "string" ? one.heading.trim() : "",
      points: Array.isArray(one?.points) ? (one.points as unknown[]).filter((p): p is string => typeof p === "string").map((p) => p.trim()).filter(Boolean) : [],
    }))
    .filter((one) => one.heading || one.points.length);
}

/** The units a line is usually priced in — any other can be typed. */
export const serviceUnits = ["per trip", "per day", "per night", "per person", "per hour", "once"];

type Line = { quantity: number; costCents: number; priceCents: number };

/**
 * A supplier's price in the client's currency, at the service's rate (2026-12-10): a quote in
 * BRL sold in USD. Rate 1 when both are in one currency.
 */
export const inClientCurrency = (costCents: number, rate = 1) => Math.round(costCents * rate);

/**
 * What the client pays, what the supplier charges (in the supplier's currency, and in the
 * client's at the rate), and our margin in the client's currency — none when the client pays
 * the supplier.
 */
export function serviceTotals(lines: Line[], payment: ServicePaymentKey, rate = 1) {
  const priceCents = lines.reduce((sum, line) => sum + line.quantity * line.priceCents, 0);
  const costCents = lines.reduce((sum, line) => sum + line.quantity * line.costCents, 0);
  const costInClientCents = inClientCurrency(costCents, rate);
  return { priceCents, costCents, costInClientCents, marginCents: payment === "THROUGH_US" ? priceCents - costInClientCents : 0 };
}

/** A price with a markup in percent, to the cent: 367.50 at 15% → 422.63; converted at the rate first. */
export const withMarkup = (costCents: number, percent: number, rate = 1) => Math.round(costCents * rate * (1 + percent / 100));

/** The markup a line carries, in percent, or null when it costs nothing. */
export const markupOf = (line: { costCents: number; priceCents: number }, rate = 1) => (line.costCents > 0 ? ((line.priceCents - line.costCents * rate) / (line.costCents * rate)) * 100 : null);

/** The rate a service was priced at, or 1 when it is all in one currency. */
export const rateOf = (service: { supplierCurrency: string | null; currency: string; exchangeRate: number | null }) =>
  service.supplierCurrency && service.supplierCurrency !== service.currency ? (service.exchangeRate ?? 1) : 1;

/** "1 BRL = 0.1843 USD". */
export const rateText = (from: string, to: string, rate: number) => `1 ${from} = ${rate.toLocaleString("en-US", { maximumSignificantDigits: 4 })} ${to}`;
