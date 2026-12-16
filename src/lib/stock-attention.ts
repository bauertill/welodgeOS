import { addDays, dayKey, today as todayDay } from "~/lib/dates";
import { formatDate } from "~/lib/format";
import { positionOf, severityLabels, type Severity } from "~/lib/position";
import type { NightRecord } from "~/lib/stay-rows";

/**
 * What on an event's stock sheet needs attention, for the morning email (doc §2.9, the owner
 * 2026-12-16: "when we manage multiple events, we should be notified for critical and warning
 * items"). The same judgement as the sheet's "Look out for" (src/lib/position.ts): warning,
 * urgent and critical — watch is left out. Nights of one hotel, room type, client and state at
 * the same level are one item, as on the sheet.
 */
export type StockAlert = {
  severity: Severity;
  level: string;
  propertyName: string;
  categoryName: string;
  client: string | null;
  /** Why, in the sheet's own words: the flag if there is one, else what the night is. */
  reason: string;
  rooms: number;
  nights: number;
  /** First night and check-out day. */
  from: string;
  to: string;
};

export function stockAlerts(nights: NightRecord[], today = todayDay()): StockAlert[] {
  const groups = new Map<string, { severity: Severity; reason: string; night: NightRecord; client: string | null; slots: Set<string>; nights: number; first: Date; last: Date }>();
  for (const night of nights) {
    const position = positionOf(
      {
        acquisitionState: night.acquisitionState,
        optionExpiry: night.optionExpiry,
        salesState: night.salesState,
        blockExpiry: night.blockExpiry,
        dueDate: night.dueDate,
        clientName: night.clientName,
        requestedBy: night.requestedBy.map((r) => r.name),
        buyPriceCents: night.buyPriceCents,
        buyCurrency: night.buyCurrency,
        sellPriceCents: night.sellPriceCents,
        sellCurrency: night.sellCurrency,
      },
      today,
    );
    if (position.severity < 2) continue;
    const client = night.clientName ?? (night.requestedBy.length ? night.requestedBy.map((r) => r.name).join(", ") : null);
    const key = [night.propertyId, night.categoryId, client ?? "", night.acquisitionState, position.sales, position.severity].join("|");
    const group = groups.get(key);
    if (group) {
      group.slots.add(night.slotId);
      group.nights += 1;
      if (night.date < group.first) group.first = night.date;
      if (night.date > group.last) group.last = night.date;
    } else {
      groups.set(key, {
        severity: position.severity,
        reason: position.flags[0] ? `${position.headline} — ${position.flags[0]}` : position.headline,
        night,
        client,
        slots: new Set([night.slotId]),
        nights: 1,
        first: night.date,
        last: night.date,
      });
    }
  }
  return [...groups.values()]
    .map((group) => ({
      severity: group.severity,
      level: severityLabels[group.severity],
      propertyName: group.night.propertyName,
      categoryName: group.night.categoryName,
      client: group.client,
      reason: group.reason,
      rooms: group.slots.size,
      nights: group.nights,
      from: formatDate(group.first),
      to: formatDate(addDays(group.last, 1)),
      sortKey: dayKey(group.first),
    }))
    .sort((a, b) => b.severity - a.severity || a.propertyName.localeCompare(b.propertyName) || a.sortKey.localeCompare(b.sortKey))
    .map(({ sortKey: _sortKey, ...alert }) => alert);
}
