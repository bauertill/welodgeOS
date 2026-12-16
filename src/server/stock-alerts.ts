import type { PrismaClient } from "generated/prisma";

import { stockAlerts, type StockAlert } from "~/lib/stock-attention";
import { flatten, nightInclude } from "~/server/inventory";

export type EventStockAlert = StockAlert & { eventId: string; eventName: string };

/**
 * Every open event's stock-sheet warnings, urgent and critical items (doc §2.9, 2026-12-16), for
 * the morning email of those who follow the whole company. Closed events are left out.
 */
export async function stockAlertsAcrossEvents(db: PrismaClient): Promise<EventStockAlert[]> {
  const events = await db.event.findMany({ where: { status: { not: "CLOSED" } }, select: { id: true, name: true }, orderBy: { startDate: "asc" } });
  const out: EventStockAlert[] = [];
  for (const event of events) {
    const nights = await db.roomNight.findMany({
      // A night nobody bought, held or asked for cannot need attention.
      where: { eventId: event.id, OR: [{ acquisitionState: { not: "NONE" } }, { salesState: { not: "NONE" } }, { requests: { some: {} } }] },
      include: nightInclude,
      orderBy: [{ slotId: "asc" }, { date: "asc" }],
    });
    for (const alert of stockAlerts(nights.map(flatten))) out.push({ ...alert, eventId: event.id, eventName: event.name });
  }
  return out.sort((a, b) => b.severity - a.severity);
}
