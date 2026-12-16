import type { PrismaClient } from "generated/prisma";
import { rateOf, serviceTotals } from "~/lib/client-services";

import { addDays, today } from "~/lib/dates";
import { missingTerms, paymentAmount, withTaxes } from "~/lib/finance";
import { deadlines, financials, summarise, type Money } from "~/lib/reporting";
import { salesStageLabels, salesStageOrder } from "~/lib/sales";
import { offerTotal } from "~/server/api/routers/offer";
import { usdRates } from "~/server/exchange-rates";
import { flatten, nightInclude } from "~/server/inventory";
import { lockContractRates } from "~/server/locked-rates";
import { agreementCheck, heldUnderContracts } from "~/server/contract-held";

/**
 * The President's Briefing (doc §2.16, the owner 2026-12-09): the whole company on one page for
 * Volki, Raphael and Brandon — every agreement and where it stands, every client and what they
 * booked, the position of what we sold against what we bought, the money in and out, and what
 * needs attention. Read only, worked out on read from the same records every other page uses.
 */

/** Money in several currencies, added up per currency. */
function add(into: Map<string, number>, currency: string | null | undefined, cents: number | null | undefined) {
  if (!currency || cents === null || cents === undefined) return;
  into.set(currency, (into.get(currency) ?? 0) + cents);
}
const asMoney = (sums: Map<string, number>): Money[] => [...sums.entries()].filter(([, cents]) => cents !== 0).map(([currency, cents]) => ({ currency, cents }));
const sumMoney = (lists: Money[][]): Money[] => {
  const sums = new Map<string, number>();
  for (const list of lists) for (const money of list) add(sums, money.currency, money.cents);
  return asMoney(sums);
};

export type AgreementStatus = "draft" | "sent" | "expired" | "signed" | "trusted" | "withdrawn" | "registered";

export async function presidentsBriefing(db: PrismaClient) {
  const now = today();
  await lockContractRates(db);

  const [events, rates, offers, contracts, payments, cutoffs, requests, sold, services] = await Promise.all([
    db.event.findMany({ orderBy: { startDate: "asc" }, select: { id: true, name: true, startDate: true, endDate: true, status: true, currency: true } }),
    usdRates(),
    db.offer.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        lines: true,
        extras: true,
        contract: { select: { id: true, documentUrl: true, signedOn: true } },
        salesRequest: { select: { id: true, client: { select: { id: true, name: true } }, event: { select: { id: true, name: true } }, owner: { select: { name: true, email: true } } } },
      },
    }),
    db.contract.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        event: { select: { id: true, name: true } },
        property: { select: { id: true, name: true } },
        contractor: { select: { id: true, name: true } },
        client: { select: { id: true, name: true } },
        offer: { select: { id: true } },
        owner: { select: { name: true, email: true } },
        _count: { select: { payments: true, cancellations: true } },
        payments: { select: { percentBasisPoints: true, amountCents: true, plusTaxes: true, deposit: true } },
        alsoCovers: { select: { id: true } },
      },
    }),
    db.contractPayment.findMany({
      include: { contract: { select: { id: true, party: true, name: true, totalCents: true, taxCents: true, currency: true, clientId: true, salesRequestId: true, event: { select: { id: true, name: true } }, property: { select: { name: true } }, contractor: { select: { name: true } }, client: { select: { name: true } } } } },
    }),
    db.contractCancellation.findMany({
      where: { handledOn: null, cutoffOn: { lte: addDays(now, 60) } },
      orderBy: { cutoffOn: "asc" },
      include: { contract: { select: { id: true, party: true, name: true, event: { select: { id: true, name: true } }, property: { select: { name: true } }, contractor: { select: { name: true } }, client: { select: { name: true } } } } },
    }),
    db.salesRequest.findMany({
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        stage: true,
        valueCents: true,
        valueCurrency: true,
        closedOn: true,
        updatedAt: true,
        event: { select: { id: true, name: true } },
        owner: { select: { name: true, email: true } },
        client: {
          select: {
            id: true,
            name: true,
            category: true,
            tradeName: true,
            companyAddress: true,
            registrationNumber: true,
            vatNumber: true,
            signatory1Name: true,
            accountManager: { select: { name: true, email: true } },
          },
        },
        contracts: { select: { id: true, totalCents: true, taxCents: true, currency: true, documentUrl: true, signedOn: true } },
      },
    }),
    db.roomNight.groupBy({ by: ["clientId", "eventId", "salesState"], where: { clientId: { not: null }, salesState: { in: ["SOLD", "BLOCKED"] } }, _count: true }),
    // Services the client accepted and pays us for (doc §4.15): they count in revenue, cost and margin.
    db.clientService.findMany({
      where: { payment: "THROUGH_US", status: "ACCEPTED" },
      select: { salesRequestId: true, currency: true, supplierCurrency: true, exchangeRate: true, salesRequest: { select: { eventId: true } }, lines: { select: { quantity: true, costCents: true, priceCents: true } } },
    }),
  ]);

  // The agreement's rooms and nights against the stock sheet, where they were written down (2026-12-16).
  const { held: agreedHeld } = await heldUnderContracts(db, contracts.filter((contract) => contract.agreedUnits !== null || contract.agreedNights !== null));

  /**
   * Accepted services we sell, by event and by request (the owner, 2026-12-10: "no need to be so
   * specific in the president's briefing but it will count towards the margin for sure").
   */
  type ServiceMoney = { revenue: Money[]; cost: Money[]; margin: Money[] };
  const serviceByEvent = new Map<string, ServiceMoney>();
  const serviceMarginByRequest = new Map<string, Money[]>();
  for (const service of services) {
    // The supplier's cost is in their currency; the margin in the client's, at the rate it was priced at.
    const totals = serviceTotals(service.lines, "THROUGH_US", rateOf(service));
    const money = (cents: number, currency = service.currency): Money[] => [{ currency, cents }];
    serviceMarginByRequest.set(service.salesRequestId, sumMoney([serviceMarginByRequest.get(service.salesRequestId) ?? [], money(totals.marginCents)]));
    const eventId = service.salesRequest.eventId;
    if (!eventId) continue;
    const was = serviceByEvent.get(eventId) ?? { revenue: [], cost: [], margin: [] };
    serviceByEvent.set(eventId, {
      revenue: sumMoney([was.revenue, money(totals.priceCents)]),
      cost: sumMoney([was.cost, money(totals.costCents, service.supplierCurrency ?? service.currency)]),
      margin: sumMoney([was.margin, money(totals.marginCents)]),
    });
  }

  /**
   * Money in US dollars at today's rate (the owner, 2026-12-09: "should be all in USD, let's use the
   * exchange rate of the day"). A currency with no rate today stays as it is, never guessed.
   */
  const toUsd = (list: Money[]): Money[] => {
    if (!list.length) return [];
    let usd = 0;
    const left: Money[] = [];
    for (const one of list) {
      const perUsd = one.currency === "USD" ? 1 : rates?.perUsd[one.currency];
      if (perUsd) usd += Math.round(one.cents / perUsd);
      else left.push(one);
    }
    return [...(usd || !left.length ? [{ currency: "USD", cents: usd }] : []), ...left];
  };

  // --- Sales against acquisitions, event by event -------------------------------------------------
  /** The margin on each client contract's sold nights: its selling price less what those rooms cost us. */
  const contractMargin = new Map<string, Money[]>();
  const contractNights = new Map<string, number>();
  const position = [];
  const attentionDeadlines = [];
  for (const event of events) {
    const nights = (await db.roomNight.findMany({ where: { eventId: event.id }, include: nightInclude, orderBy: [{ slotId: "asc" }, { date: "asc" }] })).map(flatten);
    const extra = serviceByEvent.get(event.id);
    if (!nights.length) {
      position.push({
        event,
        summary: null,
        money: null,
        services: extra ?? null,
        usd: extra ? { revenue: toUsd(extra.revenue), cost: toUsd(extra.cost), margin: toUsd(extra.margin), pipelineMargin: [], costAtRisk: [], unsoldCost: [] } : null,
      });
      continue;
    }
    const figures = financials(nights, rates);
    position.push({
      event,
      summary: summarise(nights),
      money: figures,
      services: extra ?? null,
      // Rooms and accepted services together.
      usd: {
        revenue: toUsd(sumMoney([figures.contractedRevenue, extra?.revenue ?? []])),
        cost: toUsd(sumMoney([figures.committedCost, extra?.cost ?? []])),
        margin: toUsd(sumMoney([figures.realisedMargin, extra?.margin ?? []])),
        pipelineMargin: toUsd(figures.pipelineMargin),
        costAtRisk: toUsd(figures.costAtRisk),
        // Bought and nobody holding it — sold or blocked (the owner, 2026-12-14: "what about Courtyard by Marriott?").
        unsoldCost: toUsd(figures.idleCost),
      },
    });
    const byContract = new Map<string, typeof nights>();
    for (const night of nights) {
      if (!night.salesContractId || night.salesState !== "SOLD") continue;
      byContract.set(night.salesContractId, [...(byContract.get(night.salesContractId) ?? []), night]);
    }
    for (const [contractId, sold] of byContract) {
      contractMargin.set(contractId, financials(sold, rates).realisedMargin);
      contractNights.set(contractId, sold.length);
    }
    for (const group of deadlines(nights)) {
      if (group.daysAway <= 30) attentionDeadlines.push({ event: { id: event.id, name: event.name }, ...group });
    }
  }

  type ClientAgreement = {
    id: string;
    salesRequestId: string;
    client: { id: string; name: string };
    event: { id: string; name: string } | null;
    owner: string | null;
    status: AgreementStatus;
    madeOn: Date;
    sentOn: Date | null;
    validUntil: Date;
    signedOn: Date | null;
    value: Money;
    rooms: number;
    document: string | null;
    contractId: string | null;
  };
  // --- Agreements --------------------------------------------------------------------------------
  const clientAgreements = offers.map((offer): ClientAgreement => {
    const status: AgreementStatus =
      offer.status === "SIGNED"
        ? "signed"
        : offer.status === "TRUSTED"
          ? offer.contract?.documentUrl
            ? "signed"
            : "trusted"
          : offer.status === "WITHDRAWN"
            ? "withdrawn"
            : offer.validUntil < now
              ? "expired"
              : offer.agreementSentOn || offer.sharedAt
                ? "sent"
                : "draft";
    return {
      id: offer.id,
      salesRequestId: offer.salesRequest.id,
      client: offer.salesRequest.client,
      event: offer.salesRequest.event,
      owner: offer.salesRequest.owner?.name ?? offer.salesRequest.owner?.email ?? null,
      status,
      madeOn: offer.createdAt,
      sentOn: offer.agreementSentOn ?? offer.sharedAt,
      validUntil: offer.validUntil,
      signedOn: offer.contract?.signedOn ?? offer.closedAt,
      value: { currency: offer.currency, cents: offerTotal(offer.lines, offer.extras) },
      rooms: offer.lines.reduce((sum, line) => sum + line.rooms, 0),
      document: offer.contract?.documentUrl ?? null,
      contractId: offer.contract?.id ?? null,
    };
  });
  // A client contract registered without an offer in the system (from a signed PDF) is an agreement too.
  for (const contract of contracts.filter((one) => one.party === "CLIENT" && !one.offer)) {
    clientAgreements.push({
      id: contract.id,
      salesRequestId: contract.salesRequestId ?? "",
      client: contract.client ?? { id: "", name: contract.name },
      event: contract.event,
      owner: contract.owner?.name ?? contract.owner?.email ?? null,
      status: "registered",
      madeOn: contract.createdAt,
      sentOn: contract.agreementSentOn,
      validUntil: contract.createdAt,
      signedOn: contract.signedOn,
      value: { currency: contract.currency ?? "", cents: withTaxes(contract) ?? 0 },
      rooms: 0,
      document: contract.documentUrl,
      contractId: contract.id,
    });
  }

  const supplierAgreements = contracts
    .filter((contract) => contract.party === "SUPPLIER")
    .map((contract) => ({
      id: contract.id,
      name: contract.name,
      counterparty: contract.property?.name ?? contract.contractor?.name ?? contract.name,
      kind: contract.contractor ? "Contractor" : "Hotel / landlord",
      event: contract.event,
      owner: contract.owner?.name ?? contract.owner?.email ?? null,
      sentOn: contract.agreementSentOn,
      signedOn: contract.signedOn,
      value: contract.currency ? { currency: contract.currency, cents: withTaxes(contract) ?? 0 } : null,
      document: contract.documentUrl,
      missing: missingTerms({ ...contract, agreement: agreementCheck(contract, agreedHeld.get(contract.id)) }),
    }));

  // --- Money in and out --------------------------------------------------------------------------
  const money = { CLIENT: { paid: new Map<string, number>(), open: new Map<string, number>(), overdue: new Map<string, number>() }, SUPPLIER: { paid: new Map<string, number>(), open: new Map<string, number>(), overdue: new Map<string, number>() } };
  const byClient = new Map<string, { paid: Map<string, number>; open: Map<string, number> }>();
  const overdue = [];
  for (const payment of payments) {
    const amount = paymentAmount(payment, payment.contract);
    const side = money[payment.contract.party];
    const settled = payment.status === "PAID" || payment.status === "REFUND";
    if (payment.status === "PAID") add(side.paid, payment.contract.currency, amount);
    if (!settled) add(side.open, payment.contract.currency, amount);
    if (!settled && payment.dueOn && payment.dueOn < now) {
      add(side.overdue, payment.contract.currency, amount);
      overdue.push({
        id: payment.id,
        party: payment.contract.party,
        contractId: payment.contract.id,
        event: payment.contract.event,
        counterparty: payment.contract.client?.name ?? payment.contract.property?.name ?? payment.contract.contractor?.name ?? payment.contract.name,
        dueOn: payment.dueOn,
        amount: amount === null || !payment.contract.currency ? null : { currency: payment.contract.currency, cents: amount },
      });
    }
    if (payment.contract.party === "CLIENT" && payment.contract.clientId) {
      const mine = byClient.get(payment.contract.clientId) ?? { paid: new Map(), open: new Map() };
      if (payment.status === "PAID") add(mine.paid, payment.contract.currency, amount);
      if (!settled) add(mine.open, payment.contract.currency, amount);
      byClient.set(payment.contract.clientId, mine);
    }
  }
  overdue.sort((a, b) => a.dueOn.getTime() - b.dueOn.getTime());

  // --- Clients and their bookings ----------------------------------------------------------------
  const nightsOf = new Map<string, { sold: number; blocked: number }>();
  for (const row of sold) {
    const key = `${row.clientId}|${row.eventId}`;
    const entry = nightsOf.get(key) ?? { sold: 0, blocked: 0 };
    if (row.salesState === "SOLD") entry.sold += row._count;
    else entry.blocked += row._count;
    nightsOf.set(key, entry);
  }
  type ClientRow = {
    id: string;
    name: string;
    category: string | null;
    accountManager: string | null;
    /** What the agreement needs from the client and is not there yet. */
    detailsMissing: string[];
    bookings: {
      id: string;
      event: { id: string; name: string } | null;
      stage: string;
      stageKey: string;
      owner: string | null;
      value: Money | null;
      contracted: Money | null;
      signedCopy: boolean;
      roomNightsSold: number;
      roomNightsBlocked: number;
      /** The margin on the rooms sold under its contract, in US dollars. */
      margin: Money[];
    }[];
    margin: Money[];
    contracted: Money[];
    pipeline: Money[];
    received: Money[];
    outstanding: Money[];
  };
  /**
   * What a deal is worth (the owner, 2026-12-14: "why does SRG and ZDF show – at the value?"): the
   * value set on the request; else — a deal registered straight from a signed contract, with no
   * offer to set it — its contracts' totals.
   */
  const dealValue = (request: (typeof requests)[number]): Money | null => {
    if (request.valueCents !== null && request.valueCurrency) return { currency: request.valueCurrency, cents: request.valueCents };
    const priced = request.contracts.filter((one) => one.currency);
    const currency = priced[0]?.currency;
    if (!currency || priced.some((one) => one.currency !== currency)) return null;
    return { currency, cents: priced.reduce((sum, one) => sum + (withTaxes(one) ?? 0), 0) };
  };
  const clients = new Map<string, ClientRow>();
  for (const request of requests) {
    const client = request.client;
    let row = clients.get(client.id);
    if (!row) {
      const detailsMissing = [
        !(client.tradeName ?? client.name) && "company name",
        !client.companyAddress && "registered address",
        !client.registrationNumber && "registration number",
        !client.signatory1Name && "signatory",
      ].filter((one): one is string => Boolean(one));
      row = { id: client.id, name: client.name, category: client.category, accountManager: client.accountManager?.name ?? client.accountManager?.email ?? null, detailsMissing, bookings: [], contracted: [], pipeline: [], received: [], outstanding: [], margin: [] };
      clients.set(client.id, row);
    }
    const nights = request.event ? nightsOf.get(`${client.id}|${request.event.id}`) : undefined;
    const contract = request.contracts[0];
    row.bookings.push({
      id: request.id,
      event: request.event,
      stage: salesStageLabels[request.stage],
      stageKey: request.stage,
      owner: request.owner?.name ?? request.owner?.email ?? null,
      value: dealValue(request),
      contracted: contract?.currency ? { currency: contract.currency, cents: withTaxes(contract) ?? 0 } : null,
      signedCopy: Boolean(contract?.documentUrl),
      // Under its own contract where it has one — two contracts at one event are told apart.
      roomNightsSold: request.contracts.length ? request.contracts.reduce((sum, one) => sum + (contractNights.get(one.id) ?? 0), 0) : (nights?.sold ?? 0),
      roomNightsBlocked: nights?.blocked ?? 0,
      margin: toUsd(sumMoney([...request.contracts.map((one) => contractMargin.get(one.id) ?? []), serviceMarginByRequest.get(request.id) ?? []])),
    });
  }
  const clientRows = [...clients.values()].map((row) => {
    const contracted = new Map<string, number>();
    const pipeline = new Map<string, number>();
    for (const booking of row.bookings) {
      if (booking.contracted) add(contracted, booking.contracted.currency, booking.contracted.cents);
      else if (booking.value && booking.stageKey !== "LOST") add(pipeline, booking.value.currency, booking.value.cents);
    }
    const paid = byClient.get(row.id);
    row.bookings.sort((a, b) => salesStageOrder.indexOf(a.stageKey as never) - salesStageOrder.indexOf(b.stageKey as never));
    return {
      ...row,
      contracted: asMoney(contracted),
      pipeline: asMoney(pipeline),
      received: paid ? asMoney(paid.paid) : [],
      outstanding: paid ? asMoney(paid.open) : [],
      margin: sumMoney(row.bookings.map((booking) => booking.margin)),
    };
  });
  const stageWeight = (row: (typeof clientRows)[number]) => Math.min(...row.bookings.map((booking) => salesStageOrder.indexOf(booking.stageKey as never)).map((i) => (i === salesStageOrder.indexOf("CONTRACTED") ? -1 : i)));
  clientRows.sort((a, b) => stageWeight(a) - stageWeight(b) || a.name.localeCompare(b.name));

  // --- The sales pipeline ------------------------------------------------------------------------
  const pipeline = salesStageOrder.map((stage) => {
    const these = requests.filter((request) => request.stage === stage);
    const value = new Map<string, number>();
    for (const request of these) {
      const worth = dealValue(request);
      if (worth) add(value, worth.currency, worth.cents);
    }
    return {
      stage,
      label: salesStageLabels[stage],
      count: these.length,
      value: asMoney(value),
      // Which clients, at which event — opened from the stage (the owner, 2026-12-09).
      requests: these.map((request) => ({
        id: request.id,
        client: request.client.name,
        event: request.event?.name ?? null,
        owner: request.owner?.name ?? request.owner?.email ?? null,
        value: dealValue(request),
        updatedAt: request.updatedAt,
      })),
    };
  });

  // --- What needs attention ----------------------------------------------------------------------
  const attention = {
    overdue,
    cutoffs: cutoffs.map((cutoff) => ({
      id: cutoff.id,
      contractId: cutoff.contract.id,
      party: cutoff.contract.party,
      event: cutoff.contract.event,
      counterparty: cutoff.contract.client?.name ?? cutoff.contract.property?.name ?? cutoff.contract.contractor?.name ?? cutoff.contract.name,
      cutoffOn: cutoff.cutoffOn,
      kind: cutoff.kind,
      passed: cutoff.cutoffOn < now,
    })),
    deadlines: attentionDeadlines.sort((a, b) => a.date.getTime() - b.date.getTime()),
    expiredOffers: clientAgreements.filter((agreement) => agreement.status === "expired"),
    trustedWithoutCopy: clientAgreements.filter((agreement) => agreement.status === "trusted"),
    incompleteContracts: contracts
      .map((contract) => ({ id: contract.id, party: contract.party, event: contract.event, counterparty: contract.client?.name ?? contract.property?.name ?? contract.contractor?.name ?? contract.name, missing: missingTerms({ ...contract, agreement: agreementCheck(contract, agreedHeld.get(contract.id)) }) }))
      .filter((contract) => contract.missing.length > 0),
    clientsMissingDetails: clientRows.filter((row) => row.detailsMissing.length > 0 && row.bookings.some((booking) => ["NEGOTIATION", "CONTRACTED"].includes(booking.stageKey))),
    short: position.filter((one) => one.summary && one.summary.short > 0).map((one) => ({ event: one.event, nights: one.summary!.short })),
  };

  const withPosition = position.filter((one) => one.money);
  return {
    asOf: new Date(),
    /** The day of the exchange rates every US-dollar figure uses. */
    rateDate: rates?.date ?? null,
    totals: {
      revenue: toUsd(sumMoney([...withPosition.map((one) => one.money!.contractedRevenue), ...[...serviceByEvent.values()].map((one) => one.revenue)])),
      cost: toUsd(sumMoney([...withPosition.map((one) => one.money!.committedCost), ...[...serviceByEvent.values()].map((one) => one.cost)])),
      margin: toUsd(sumMoney([...withPosition.map((one) => one.money!.realisedMargin), ...[...serviceByEvent.values()].map((one) => one.margin)])),
      costAtRisk: toUsd(sumMoney(withPosition.map((one) => one.money!.costAtRisk))),
      unsoldCost: toUsd(sumMoney(withPosition.map((one) => one.money!.idleCost))),
      received: toUsd(asMoney(money.CLIENT.paid)),
      receivable: toUsd(asMoney(money.CLIENT.open)),
      receivableOverdue: toUsd(asMoney(money.CLIENT.overdue)),
      paid: toUsd(asMoney(money.SUPPLIER.paid)),
      payable: toUsd(asMoney(money.SUPPLIER.open)),
      payableOverdue: toUsd(asMoney(money.SUPPLIER.overdue)),
      awaitingSignature: clientAgreements.filter((agreement) => agreement.status === "sent").length,
      signed: clientAgreements.filter((agreement) => ["signed", "registered", "trusted"].includes(agreement.status)).length,
      attention:
        overdue.length +
        attention.cutoffs.length +
        attention.deadlines.length +
        attention.expiredOffers.length +
        attention.trustedWithoutCopy.length +
        attention.incompleteContracts.length +
        attention.clientsMissingDetails.length +
        attention.short.length,
    },
    position,
    clientAgreements,
    supplierAgreements,
    clients: clientRows,
    pipeline,
    attention,
  };
}

export type PresidentsBriefing = Awaited<ReturnType<typeof presidentsBriefing>>;
