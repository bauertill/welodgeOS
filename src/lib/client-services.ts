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

/** The units a line is usually priced in — any other can be typed. */
export const serviceUnits = ["per trip", "per day", "per night", "per person", "per hour", "once"];

type Line = { quantity: number; costCents: number; priceCents: number };

/** What the client pays, what the supplier charges, and our margin — none when the client pays the supplier. */
export function serviceTotals(lines: Line[], payment: ServicePaymentKey) {
  const priceCents = lines.reduce((sum, line) => sum + line.quantity * line.priceCents, 0);
  const costCents = lines.reduce((sum, line) => sum + line.quantity * line.costCents, 0);
  return { priceCents, costCents, marginCents: payment === "THROUGH_US" ? priceCents - costCents : 0 };
}

/** A price with a markup in percent, to the cent: 367.50 at 15% → 422.63. */
export const withMarkup = (costCents: number, percent: number) => Math.round(costCents * (1 + percent / 100));

/** The markup a line carries, in percent, or null when it costs nothing. */
export const markupOf = (line: { costCents: number; priceCents: number }) => (line.costCents > 0 ? ((line.priceCents - line.costCents) / line.costCents) * 100 : null);
