import type { PrismaClient } from "generated/prisma";

import { today } from "~/lib/dates";
import { paymentAmount, withTaxes } from "~/lib/finance";
import { starterRisks, type RiskScenario } from "~/lib/risks";
import { usdRates } from "~/server/exchange-rates";

/**
 * The President's Briefing › Risks (doc §2.16, the president 2026-12-17): the risk register, and
 * what losing a client, losing a hotel or an event being cancelled would cost — worked out on read
 * from the same room-nights, contracts and payments the rest of the system shows, in US dollars at
 * the day's rate. Nothing here is stored but the board's own scores and notes on each risk.
 */

export type RegisterRisk = {
  /** The starting risk's key, or the row's id for one the board added. */
  ref: string;
  starter: boolean;
  /** The saved row, once the board changed it. */
  id: string | null;
  title: string;
  category: string;
  description: string;
  likelihood: number;
  impact: number;
  residualLikelihood: number | null;
  residualImpact: number | null;
  owner: string;
  controls: string;
  legal: string;
  status: "OPEN" | "WATCH" | "CLOSED";
  hidden: boolean;
  scenario: RiskScenario | null;
  updatedAt: Date | null;
};

export async function riskRegister(db: Pick<PrismaClient, "risk">): Promise<RegisterRisk[]> {
  const rows = await db.risk.findMany({ orderBy: { createdAt: "asc" } });
  const byKey = new Map(rows.filter((row) => row.key).map((row) => [row.key!, row]));
  const fromRow = (row: (typeof rows)[number]) => ({
    id: row.id,
    title: row.title,
    category: row.category,
    description: row.description ?? "",
    likelihood: row.likelihood,
    impact: row.impact,
    residualLikelihood: row.residualLikelihood,
    residualImpact: row.residualImpact,
    owner: row.owner ?? "",
    controls: row.controls ?? "",
    legal: row.legal ?? "",
    status: row.status,
    hidden: row.hidden,
    updatedAt: row.updatedAt,
  });
  return [
    ...starterRisks.map((starter): RegisterRisk => {
      const row = byKey.get(starter.key);
      return row
        ? { ref: starter.key, starter: true, scenario: starter.scenario ?? null, ...fromRow(row) }
        : {
            ref: starter.key,
            starter: true,
            id: null,
            title: starter.title,
            category: starter.category,
            description: starter.description,
            likelihood: starter.likelihood,
            impact: starter.impact,
            residualLikelihood: null,
            residualImpact: null,
            owner: starter.owner ?? "",
            controls: starter.controls,
            legal: starter.legal,
            status: "OPEN",
            hidden: false,
            scenario: starter.scenario ?? null,
            updatedAt: null,
          };
    }),
    ...rows.filter((row) => !row.key).map((row): RegisterRisk => ({ ref: row.id, starter: false, scenario: null, ...fromRow(row) })),
  ];
}

const isPaid = (status: string) => status === "PAID";

export async function riskAnalysis(db: PrismaClient) {
  const now = today();
  const [register, rates, events, contracts, nights] = await Promise.all([
    riskRegister(db),
    usdRates(),
    db.event.findMany({ orderBy: { startDate: "asc" }, select: { id: true, name: true, startDate: true, endDate: true } }),
    db.contract.findMany({
      select: {
        id: true,
        name: true,
        party: true,
        eventId: true,
        propertyId: true,
        clientId: true,
        totalCents: true,
        taxCents: true,
        currency: true,
        alsoCovers: { select: { id: true } },
        client: { select: { id: true, name: true } },
        contractor: { select: { name: true } },
        payments: { select: { percentBasisPoints: true, amountCents: true, plusTaxes: true, deposit: true, status: true } },
        cancellations: { where: { handledOn: null, cutoffOn: { gte: now } }, orderBy: { cutoffOn: "asc" }, take: 1, select: { cutoffOn: true } },
      },
    }),
    db.roomNight.findMany({
      where: { OR: [{ acquisitionState: "BOUGHT" }, { salesState: "SOLD" }] },
      select: {
        eventId: true,
        acquisitionState: true,
        salesState: true,
        buyPriceCents: true,
        buyCurrency: true,
        sellPriceCents: true,
        sellCurrency: true,
        clientId: true,
        client: { select: { name: true } },
        slot: { select: { category: { select: { property: { select: { id: true, name: true } } } } } },
      },
    }),
  ]);

  /** US cents at today's rate; a currency with no rate today counts as nothing, and is said. */
  const missingRates = new Set<string>();
  const usd = (cents: number | null | undefined, currency: string | null | undefined) => {
    if (!cents) return 0;
    if (!currency || currency === "USD") return cents;
    const perUsd = rates?.perUsd[currency];
    if (!perUsd) {
      missingRates.add(currency);
      return 0;
    }
    return Math.round(cents / perUsd);
  };

  /** What has been paid, and is still to pay, on a contract — deposits on top of the total left out. */
  const paidAndOwed = (contract: (typeof contracts)[number]) => {
    let paid = 0;
    for (const payment of contract.payments) {
      if (payment.deposit || !isPaid(payment.status)) continue;
      paid += usd(paymentAmount(payment, contract), contract.currency);
    }
    const total = usd(withTaxes(contract), contract.currency);
    return { total, paid, owed: Math.max(0, total - paid) };
  };

  // --- If we lose a client -------------------------------------------------------------------
  type ClientRow = { id: string; name: string; contracted: number; received: number; soldNights: number; revenue: number; cost: number; events: Set<string> };
  const clients = new Map<string, ClientRow>();
  const clientRow = (id: string, name: string) => {
    const row = clients.get(id) ?? { id, name, contracted: 0, received: 0, soldNights: 0, revenue: 0, cost: 0, events: new Set<string>() };
    clients.set(id, row);
    return row;
  };
  for (const contract of contracts) {
    if (contract.party !== "CLIENT" || !contract.client) continue;
    const row = clientRow(contract.client.id, contract.client.name);
    const money = paidAndOwed(contract);
    row.contracted += money.total;
    row.received += money.paid;
    row.events.add(contract.eventId);
  }
  for (const night of nights) {
    if (night.salesState !== "SOLD" || !night.clientId || !night.client) continue;
    const row = clientRow(night.clientId, night.client.name);
    row.soldNights += 1;
    row.revenue += usd(night.sellPriceCents, night.sellCurrency);
    row.cost += usd(night.buyPriceCents, night.buyCurrency);
    row.events.add(night.eventId);
  }
  const totalContracted = [...clients.values()].reduce((sum, row) => sum + Math.max(row.contracted, row.revenue), 0);
  const eventName = new Map(events.map((event) => [event.id, event.name]));
  const byClient = [...clients.values()]
    .map((row) => {
      const contracted = Math.max(row.contracted, row.revenue);
      return {
        id: row.id,
        name: row.name,
        events: [...row.events].map((id) => eventName.get(id) ?? "").filter(Boolean),
        contracted,
        received: row.received,
        stillOwed: Math.max(0, contracted - row.received),
        soldNights: row.soldNights,
        /** What their rooms cost us — left with us if they walk away. */
        roomCost: row.cost,
        margin: row.revenue - row.cost,
        share: totalContracted ? contracted / totalContracted : 0,
      };
    })
    .filter((row) => row.contracted > 0 || row.roomCost > 0)
    .sort((a, b) => b.contracted - a.contracted);

  // --- If we lose a hotel ----------------------------------------------------------------------
  type HotelRow = {
    id: string;
    name: string;
    eventId: string;
    boughtNights: number;
    cost: number;
    soldNights: number;
    soldCost: number;
    soldRevenue: number;
    clients: Set<string>;
    paid: number;
    owed: number;
  };
  const hotels = new Map<string, HotelRow>();
  const hotelRow = (eventId: string, property: { id: string; name: string }) => {
    const key = `${eventId}|${property.id}`;
    const row = hotels.get(key) ?? { id: property.id, name: property.name, eventId, boughtNights: 0, cost: 0, soldNights: 0, soldCost: 0, soldRevenue: 0, clients: new Set<string>(), paid: 0, owed: 0 };
    hotels.set(key, row);
    return row;
  };
  for (const night of nights) {
    if (night.acquisitionState !== "BOUGHT") continue;
    const row = hotelRow(night.eventId, night.slot.category.property);
    const cost = usd(night.buyPriceCents, night.buyCurrency);
    row.boughtNights += 1;
    row.cost += cost;
    if (night.salesState === "SOLD") {
      row.soldNights += 1;
      row.soldCost += cost;
      row.soldRevenue += usd(night.sellPriceCents, night.sellCurrency);
      if (night.client) row.clients.add(night.client.name);
    }
  }
  // A hotel agreement's payments, shared over the properties it covers by what their rooms cost.
  for (const contract of contracts) {
    if (contract.party !== "SUPPLIER" || !contract.propertyId) continue;
    const covered = [contract.propertyId, ...contract.alsoCovers.map((one) => one.id)];
    const rows = covered.map((id) => hotels.get(`${contract.eventId}|${id}`)).filter((row): row is HotelRow => Boolean(row));
    if (!rows.length) continue;
    const money = paidAndOwed(contract);
    const weight = rows.reduce((sum, row) => sum + row.cost, 0);
    for (const row of rows) {
      const share = weight ? row.cost / weight : 1 / rows.length;
      row.paid += Math.round(money.paid * share);
      row.owed += Math.round(money.owed * share);
    }
  }
  const byHotel = [...hotels.values()]
    .map((row) => ({ ...row, event: eventName.get(row.eventId) ?? "", clients: [...row.clients].sort() }))
    .sort((a, b) => b.soldRevenue + b.paid - (a.soldRevenue + a.paid));

  // --- If an event is cancelled ----------------------------------------------------------------
  const byEvent = events
    .map((event) => {
      let supplierTotal = 0,
        paidOut = 0,
        clientTotal = 0,
        received = 0;
      let nextCutoff: Date | null = null;
      for (const contract of contracts) {
        if (contract.eventId !== event.id) continue;
        const money = paidAndOwed(contract);
        if (contract.party === "SUPPLIER") {
          supplierTotal += money.total;
          paidOut += money.paid;
          const cutoff = contract.cancellations[0]?.cutoffOn ?? null;
          if (cutoff && (!nextCutoff || cutoff < nextCutoff)) nextCutoff = cutoff;
        } else {
          clientTotal += money.total;
          received += money.paid;
        }
      }
      // Rooms bought with no total on an agreement still count as committed, at their nightly cost.
      const boughtCost = nights.filter((night) => night.eventId === event.id && night.acquisitionState === "BOUGHT").reduce((sum, night) => sum + usd(night.buyPriceCents, night.buyCurrency), 0);
      const committed = Math.max(supplierTotal, boughtCost);
      return {
        id: event.id,
        name: event.name,
        startDate: event.startDate,
        committed,
        paidOut,
        stillToPay: Math.max(0, committed - paidOut),
        contracted: clientTotal,
        received,
        stillDue: Math.max(0, clientTotal - received),
        nextCutoff,
        /** Everyone keeps what has changed hands, nothing more is paid. */
        freeze: received - paidOut,
        /** Hotels hold us to every agreement; clients are let off and get their money back. */
        worst: -committed,
      };
    })
    .filter((row) => row.committed || row.contracted);

  return {
    asOf: new Date(),
    rateDate: rates?.date ?? null,
    missingRates: [...missingRates],
    register,
    byClient,
    byHotel,
    byEvent,
  };
}

export type RiskAnalysis = Awaited<ReturnType<typeof riskAnalysis>>;
