import { addDays, dayKey, daysUntil, today as todayDay } from "~/lib/dates";
import { isHardHold } from "~/lib/inventory";
import {
  LOOKAHEAD_DAYS,
  REMINDER_WINDOW_DAYS,
  deadlineUrgency,
  displayedSalesState,
  positionOf,
  type DeadlineUrgency,
  type Severity,
} from "~/lib/position";
import type { NightRecord } from "~/lib/stay-rows";

/**
 * The derived views of §5 and the money of §7. Nothing here is stored: every
 * figure is a sum over room-nights, computed on read, so a report can never
 * drift from the position it describes.
 *
 * **Totals are never converted** (invariant §4.5.9). Every total states the
 * currency it is in. The one exception is a night's margin when it is bought in
 * one currency and sold in another (the Women's World Cup: bought in reais, sold
 * in dollars): the buying price is turned into the selling currency, so the
 * margin is in what the client pays — at the rate locked when its contract was
 * signed, or today's while there is none (2026-11-19).
 */

export type Money = { currency: string; cents: number };

/** Accumulates cents per currency, because a single total would be a lie. */
class Purse {
  private readonly byCurrency = new Map<string, number>();

  add(cents: number | null | undefined, currency: string | null | undefined) {
    if (cents === null || cents === undefined || !currency) return;
    this.byCurrency.set(currency, (this.byCurrency.get(currency) ?? 0) + cents);
  }

  get total(): Money[] {
    return [...this.byCurrency.entries()]
      .map(([currency, cents]) => ({ currency, cents }))
      .sort((a, b) => b.cents - a.cents);
  }
}

/** What we would expect to pay for a night we have not negotiated a rate for. */
const expectedBuyPrice = (night: NightRecord): Money | null => {
  if (night.buyPriceCents !== null && night.buyCurrency) {
    return { currency: night.buyCurrency, cents: night.buyPriceCents };
  }
  if (night.indicativePriceCents !== null) {
    return {
      currency: night.indicativeCurrency,
      cents: night.indicativePriceCents,
    };
  }
  return null;
};

const held = (night: NightRecord) => night.acquisitionState === "BOUGHT";
const sold = (night: NightRecord) => night.salesState === "SOLD";
const hardHold = (night: NightRecord) => isHardHold(night.salesState);

// ---------------------------------------------------------------------------
// §5.1 — position per property / category / night
// ---------------------------------------------------------------------------

export type PositionCell = {
  propertyId: string;
  propertyName: string;
  categoryId: string;
  categoryName: string;
  date: Date;
  rooms: number;
  /** How many of those rooms sit in each acquisition state. */
  bought: number;
  option: number;
  inProgress: number;
  unstarted: number;
  released: number;
  /** Hard holds. */
  soldCount: number;
  blocked: number;
  /** Request pressure: how many distinct clients are asking, and for how many rooms. */
  requestingClients: number;
  roomsRequested: number;
  /** Net position (doc §5.1). */
  heldRooms: number;
  committed: number;
  short: number;
  long: number;
  /** The loudest severity on this night, for colour and sorting. */
  severity: Severity;
};

export function positionByNight(nights: NightRecord[], today = todayDay()): PositionCell[] {
  const cells = new Map<string, PositionCell & { requesters: Set<string> }>();

  for (const night of nights) {
    const key = `${night.categoryId}|${dayKey(night.date)}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = {
        propertyId: night.propertyId,
        propertyName: night.propertyName,
        categoryId: night.categoryId,
        categoryName: night.categoryName,
        date: night.date,
        rooms: 0,
        bought: 0,
        option: 0,
        inProgress: 0,
        unstarted: 0,
        released: 0,
        soldCount: 0,
        blocked: 0,
        requestingClients: 0,
        roomsRequested: 0,
        heldRooms: 0,
        committed: 0,
        short: 0,
        long: 0,
        severity: 0,
        requesters: new Set<string>(),
      };
      cells.set(key, cell);
    }

    cell.rooms += 1;
    if (night.acquisitionState === "BOUGHT") cell.bought += 1;
    if (night.acquisitionState === "OPTION") cell.option += 1;
    if (night.acquisitionState === "IN_PROGRESS") cell.inProgress += 1;
    if (night.acquisitionState === "NONE") cell.unstarted += 1;
    if (night.acquisitionState === "RELEASED") cell.released += 1;
    if (night.salesState === "SOLD") cell.soldCount += 1;
    if (night.salesState === "BLOCKED") cell.blocked += 1;

    if (night.requestedBy.length) {
      cell.roomsRequested += 1;
      for (const requester of night.requestedBy) cell.requesters.add(requester.id);
    }

    if (held(night)) cell.heldRooms += 1;
    if (sold(night)) cell.committed += 1;
    if (sold(night) && !held(night)) cell.short += 1;
    if (held(night) && !hardHold(night)) cell.long += 1;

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
    if (position.severity > cell.severity) cell.severity = position.severity;
  }

  return [...cells.values()]
    .map(({ requesters, ...cell }) => ({
      ...cell,
      requestingClients: requesters.size,
    }))
    .sort(
      (a, b) =>
        a.propertyName.localeCompare(b.propertyName) ||
        a.categoryName.localeCompare(b.categoryName) ||
        a.date.getTime() - b.date.getTime(),
    );
}

// ---------------------------------------------------------------------------
// §5.2 — exposure
// ---------------------------------------------------------------------------

export type Exposure = {
  /** Sold or blocked without being bought (doc §10, "short"). */
  short: {
    soldNights: number;
    blockedNights: number;
    /** The buy cost we have not secured, at negotiated or indicative rates. */
    unsecuredCost: Money[];
    /** The revenue we would fail to deliver if we cannot buy it. */
    revenueAtRisk: Money[];
    /** Nights we cannot value at all, because nobody has priced the category. */
    unpriced: number;
  };
  /** Bought with no hard hold — money sitting on the book (doc §10, "long"). */
  long: { nights: number; committedCost: Money[] };
  /** Everything whose option or block runs out inside the reminder window. */
  deadline: { nights: number; value: Money[] };
};

export function exposure(nights: NightRecord[], today = todayDay()): Exposure {
  const unsecuredCost = new Purse();
  const revenueAtRisk = new Purse();
  const committedCost = new Purse();
  const deadlineValue = new Purse();

  let soldNights = 0;
  let blockedNights = 0;
  let unpriced = 0;
  let longNights = 0;
  let deadlineNights = 0;

  for (const night of nights) {
    // Selling before buying is allowed — it is the business — but it is never
    // invisible (invariant §4.5.6).
    if (hardHold(night) && !held(night)) {
      if (night.salesState === "SOLD") soldNights += 1;
      else blockedNights += 1;

      const expected = expectedBuyPrice(night);
      if (expected) unsecuredCost.add(expected.cents, expected.currency);
      else unpriced += 1;

      if (night.salesState === "SOLD") {
        revenueAtRisk.add(night.sellPriceCents, night.sellCurrency);
      }
    }

    if (held(night) && !hardHold(night)) {
      longNights += 1;
      committedCost.add(night.buyPriceCents, night.buyCurrency);
    }

    const optionSoon =
      night.acquisitionState === "OPTION" &&
      daysUntil(night.optionExpiry ?? addDays(today, 999), today) <=
        REMINDER_WINDOW_DAYS;
    const blockSoon =
      night.salesState === "BLOCKED" &&
      daysUntil(night.blockExpiry ?? addDays(today, 999), today) <=
        REMINDER_WINDOW_DAYS;

    if (optionSoon || blockSoon) {
      deadlineNights += 1;
      const expected = expectedBuyPrice(night);
      if (expected) deadlineValue.add(expected.cents, expected.currency);
    }
  }

  return {
    short: {
      soldNights,
      blockedNights,
      unsecuredCost: unsecuredCost.total,
      revenueAtRisk: revenueAtRisk.total,
      unpriced,
    },
    long: { nights: longNights, committedCost: committedCost.total },
    deadline: { nights: deadlineNights, value: deadlineValue.total },
  };
}

// ---------------------------------------------------------------------------
// §5.3 — availability
// ---------------------------------------------------------------------------

export type Availability = {
  propertyId: string;
  propertyName: string;
  categoryId: string;
  categoryName: string;
  /** The window this figure is for: the nights we hold inventory over. */
  from: Date;
  to: Date;
  nights: number;
  slots: number;
  /**
   * The legacy definition, kept as the default: whole slots free on *every*
   * night, where free means held by us and not sold. Optimistic — it assumes
   * blocks lapse.
   */
  offerable: number;
  /** The same figure with blocks counted as taken. What is genuinely free. */
  genuinelyFree: number;
  /**
   * The stock sheet's figure (§5.4): rooms where at least half of their
   * room-nights in the window are ours and not sold. In practice every room
   * checks in and out on different days, so "free on every night" is too
   * strict to be useful at a glance. A block does not take a night.
   */
  mostlyFree: number;
};

/**
 * Availability is deliberately **all-or-nothing per slot**: a room free for 19
 * of 21 nights contributes zero, because we sell whole stays, not fragments
 * (doc §5.3).
 *
 * The window is per `(property, category)` — a hotel may be relevant for only
 * part of an event. With no window given it is taken from the nights that
 * exist, which is a reporting choice, not a commercial fact (doc §9, question 10).
 */
export function availability(
  nights: NightRecord[],
  window?: { checkIn: Date; checkOut: Date },
): Availability[] {
  const groups = new Map<string, NightRecord[]>();
  for (const night of nights) {
    const list = groups.get(night.categoryId);
    if (list) list.push(night);
    else groups.set(night.categoryId, [night]);
  }

  return [...groups.values()]
    .map((group) => {
      const first = group[0]!;
      const dates = group.map((night) => night.date.getTime());
      const from = window?.checkIn ?? new Date(Math.min(...dates));
      const to = window?.checkOut ?? addDays(new Date(Math.max(...dates)), 1);

      const inWindow = group.filter(
        (night) => night.date >= from && night.date < to,
      );
      const nightKeys = new Set(inWindow.map((night) => dayKey(night.date)));

      const bySlot = new Map<string, NightRecord[]>();
      for (const night of inWindow) {
        const list = bySlot.get(night.slotId);
        if (list) list.push(night);
        else bySlot.set(night.slotId, [night]);
      }

      // A slot only counts if it is free on *every* night of the window, which
      // means it must also have a night on record for every one of them.
      const countWhole = (isFree: (night: NightRecord) => boolean) =>
        [...bySlot.values()].filter(
          (slotNights) =>
            slotNights.length === nightKeys.size &&
            slotNights.every(isFree),
        ).length;

      return {
        propertyId: first.propertyId,
        propertyName: first.propertyName,
        categoryId: first.categoryId,
        categoryName: first.categoryName,
        from,
        to,
        nights: nightKeys.size,
        slots: bySlot.size,
        // "Held" is BOUGHT or OPTION: we cannot offer what we have not secured.
        offerable: countWhole(
          (night) =>
            (night.acquisitionState === "BOUGHT" ||
              night.acquisitionState === "OPTION") &&
            night.salesState !== "SOLD",
        ),
        genuinelyFree: countWhole(
          (night) =>
            (night.acquisitionState === "BOUGHT" ||
              night.acquisitionState === "OPTION") &&
            !isHardHold(night.salesState),
        ),
        mostlyFree: [...bySlot.values()].filter((slotNights) => {
          const free = slotNights.filter(
            (night) =>
              (night.acquisitionState === "BOUGHT" || night.acquisitionState === "OPTION") &&
              night.salesState !== "SOLD",
          ).length;
          return free * 2 >= slotNights.length;
        }).length,
      };
    })
    .sort(
      (a, b) =>
        a.propertyName.localeCompare(b.propertyName) ||
        a.categoryName.localeCompare(b.categoryName),
    );
}

// ---------------------------------------------------------------------------
// §4.6 — the deadline dashboard
// ---------------------------------------------------------------------------

export type DeadlineGroup = {
  key: string;
  kind: "option" | "block" | "due";
  /** What is at stake, said plainly. */
  headline: string;
  date: Date;
  daysAway: number;
  urgency: DeadlineUrgency;
  /** Where it falls for the Deadlines page: already passed, this week, or this month. */
  window: "passed" | "week" | "month";
  propertyId: string;
  propertyName: string;
  categoryName: string;
  clientId: string | null;
  clientName: string | null;
  /**
   * Who is named on the nights themselves — the rep with the hotel for an
   * option, the rep with the client for a client's deadline (doc §4.7).
   */
  ownerIds: string[];
  /** The sales requests the held nights belong to — whose account managers stand in for an owner. */
  salesRequestIds: string[];
  rooms: number;
  nights: number;
  value: Money[];
  severity: Severity;
};

/**
 * Everything expiring, soonest first, grouped by property and client, with the
 * value at stake — the aggregation the legacy calendar reminders used, which is
 * one entry per supplier per expiry date rather than one per row (doc §4.6).
 */
export function deadlines(nights: NightRecord[], today = todayDay()): DeadlineGroup[] {
  const groups = new Map<
    string,
    Omit<DeadlineGroup, "rooms" | "value" | "nights" | "ownerIds" | "salesRequestIds"> & {
      owners: Set<string>;
      requests: Set<string>;
      slots: Set<string>;
      purse: Purse;
      nights: number;
    }
  >();

  const record = (
    night: NightRecord,
    kind: DeadlineGroup["kind"],
    date: Date,
    headline: string,
    clientName: string | null,
    severity: Severity,
    cents: number | null,
    currency: string | null,
  ) => {
    const key = `${kind}|${night.propertyId}|${night.categoryId}|${clientName ?? ""}|${dayKey(date)}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        kind,
        headline,
        date,
        daysAway: daysUntil(date, today),
        urgency: deadlineUrgency(date, today),
        window: daysUntil(date, today) < 0 ? "passed" : daysUntil(date, today) <= REMINDER_WINDOW_DAYS ? "week" : "month",
        propertyId: night.propertyId,
        propertyName: night.propertyName,
        categoryName: night.categoryName,
        clientId: kind === "option" ? null : night.clientId,
        clientName,
        severity,
        owners: new Set<string>(),
        requests: new Set<string>(),
        slots: new Set<string>(),
        purse: new Purse(),
        nights: 0,
      };
      groups.set(key, group);
    }
    group.slots.add(night.slotId);
    const owner = kind === "option" ? night.acquisitionOwnerId : night.salesOwnerId;
    if (owner) group.owners.add(owner);
    if (kind !== "option" && night.salesRequestId) group.requests.add(night.salesRequestId);
    group.nights += 1;
    group.purse.add(cents, currency);
    if (severity > group.severity) group.severity = severity;
  };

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

    // What falls within the month ahead, or has already passed (doc §4.6).
    const ahead = (date: Date) => daysUntil(date, today) <= LOOKAHEAD_DAYS;
    if (night.acquisitionState === "OPTION" && night.optionExpiry) {
      if (ahead(night.optionExpiry)) {
        const expected = expectedBuyPrice(night);
        record(
          night,
          "option",
          night.optionExpiry,
          "Exercise the option, extend it or let it go",
          night.clientName,
          position.severity,
          expected?.cents ?? null,
          expected?.currency ?? null,
        );
      }
    }

    if (night.salesState === "BLOCKED" && night.blockExpiry) {
      if (ahead(night.blockExpiry)) {
        record(
          night,
          "block",
          night.blockExpiry,
          "Chase the client's decision",
          night.clientName,
          position.severity,
          night.sellPriceCents,
          night.sellCurrency,
        );
      }
    }

    // The due date is the client's decision deadline while the hold is still
    // open — SOLD means they already signed, so it stops being a clock once
    // the sale closes (doc §4.2, §4.6).
    if (night.salesState === "BLOCKED" && night.dueDate) {
      if (ahead(night.dueDate)) {
        record(
          night,
          "due",
          night.dueDate,
          "Payment due",
          night.clientName,
          position.severity,
          night.sellPriceCents,
          night.sellCurrency,
        );
      }
    }
  }

  return [...groups.values()]
    .map(({ slots, purse, owners, requests, ...group }) => ({
      ...group,
      ownerIds: [...owners],
      salesRequestIds: [...requests],
      rooms: slots.size,
      value: purse.total,
    }))
    .sort(
      (a, b) =>
        a.date.getTime() - b.date.getTime() ||
        b.severity - a.severity ||
        a.propertyName.localeCompare(b.propertyName),
    );
}

// ---------------------------------------------------------------------------
// §7 — financials
// ---------------------------------------------------------------------------

export type Financials = {
  committedCost: Money[];
  contractedRevenue: Money[];
  realisedMargin: Money[];
  pipelineMargin: Money[];
  costAtRisk: Money[];
  idleCost: Money[];
  /**
   * Nights bought and sold in different currencies whose margin used the rates
   * locked when their contracts were signed.
   */
  marginLocked: number;
  /**
   * Nights bought and sold in different currencies with no locked rate yet (an
   * unsigned contract, or none), whose margin used today's rate — and its date.
   */
  marginConverted: number;
  rateDate: string | null;
  /**
   * Nights bought and sold in different currencies left out because the day's
   * rate could not be fetched — never a guessed rate.
   */
  marginNotComparable: number;
};

/** Rates as units of each currency per US dollar, and the day they are for. */
export type DayRates = { date: string; perUsd: Record<string, number> };

/**
 * A night's buying price in its selling currency: through the dollar, at each
 * side's contract rate locked at signing where it has one, else today's.
 */
function costInSellCurrency(night: NightRecord, rates: DayRates | null): { cents: number; locked: boolean } | null {
  const buy = night.buyCurrency!;
  const sell = night.sellCurrency!;
  if (buy === sell) return { cents: night.buyPriceCents!, locked: true };
  let locked = true;
  const perUsd = (currency: string, lock: NightRecord["acquisitionRate"]) => {
    if (currency === "USD") return 1;
    if (lock && lock.currency === currency) return lock.perUsd;
    locked = false;
    return rates?.perUsd[currency] ?? null;
  };
  const buyPerUsd = perUsd(buy, night.acquisitionRate);
  const sellPerUsd = perUsd(sell, night.salesRate);
  if (!buyPerUsd || !sellPerUsd) return null;
  return { cents: Math.round((night.buyPriceCents! / buyPerUsd) * sellPerUsd), locked };
}

export function financials(nights: NightRecord[], rates: DayRates | null = null): Financials {
  const committedCost = new Purse();
  const contractedRevenue = new Purse();
  const realisedMargin = new Purse();
  const pipelineMargin = new Purse();
  const costAtRisk = new Purse();
  const idleCost = new Purse();
  let marginNotComparable = 0;
  let marginConverted = 0;
  let marginLocked = 0;

  for (const night of nights) {
    if (held(night)) committedCost.add(night.buyPriceCents, night.buyCurrency);
    if (sold(night)) contractedRevenue.add(night.sellPriceCents, night.sellCurrency);

    const hasBoth =
      night.buyPriceCents !== null &&
      night.sellPriceCents !== null &&
      night.buyCurrency &&
      night.sellCurrency;

    if (hasBoth) {
      // Bought in another currency: the buying price in the selling currency,
      // at the rate locked at signing (else today's), so the margin is in what
      // the client pays.
      const cost = costInSellCurrency(night, rates);
      if (cost === null) {
        marginNotComparable += 1;
      } else {
        if (night.buyCurrency !== night.sellCurrency) {
          if (cost.locked) marginLocked += 1;
          else marginConverted += 1;
        }
        const margin = night.sellPriceCents! - cost.cents;
        // Realised and pipeline margin are never added together (doc §7).
        const purse = held(night) && sold(night) ? realisedMargin : pipelineMargin;
        purse.add(margin, night.sellCurrency);
      }
    }

    // The number that makes short exposure concrete: what it will cost to buy
    // what we have already sold.
    if (sold(night) && !held(night)) {
      const expected = expectedBuyPrice(night);
      if (expected) costAtRisk.add(expected.cents, expected.currency);
    }

    if (held(night) && !hardHold(night)) {
      idleCost.add(night.buyPriceCents, night.buyCurrency);
    }
  }

  return {
    committedCost: committedCost.total,
    contractedRevenue: contractedRevenue.total,
    realisedMargin: realisedMargin.total,
    pipelineMargin: pipelineMargin.total,
    costAtRisk: costAtRisk.total,
    idleCost: idleCost.total,
    marginLocked,
    marginConverted,
    rateDate: marginConverted > 0 ? (rates?.date ?? null) : null,
    marginNotComparable,
  };
}

/** One client's share of an event (doc §5, the owner 2026-12-14: "per-client margin and nights"). */
export type ClientPosition = {
  clientId: string;
  clientName: string;
  /** Room-nights sold to them, and of those, bought from the supplier. */
  soldNights: number;
  soldAndBought: number;
  /** Room-nights blocked for them, not yet sold. */
  blockedNights: number;
  /** What they owe us for the nights sold. */
  revenue: Money[];
  /** Margin on nights both bought and sold — and on the rest with both prices known. Never added together. */
  realisedMargin: Money[];
  pipelineMargin: Money[];
  /** Realised margin over the revenue of those same nights, where one currency: 0.18 is 18%. */
  realisedPercent: number | null;
  /** Sold nights with no selling or buying price yet, so no margin. */
  unpriced: number;
};

/**
 * Each client's nights and margin at an event, the busiest first. The same rules as the event's
 * own money (§7): a margin bought in another currency uses the contract's locked rate, else today's;
 * realised and pipeline margin are kept apart.
 */
export function clientPositions(nights: NightRecord[], rates: DayRates | null = null): ClientPosition[] {
  type Row = ClientPosition & { revenuePurse: Purse; realisedPurse: Purse; pipelinePurse: Purse; realisedRevenue: Purse };
  const rows = new Map<string, Row>();
  for (const night of nights) {
    if (!night.clientId || (night.salesState !== "SOLD" && night.salesState !== "BLOCKED")) continue;
    let row = rows.get(night.clientId);
    if (!row) {
      row = {
        clientId: night.clientId,
        clientName: night.clientName ?? "A client",
        soldNights: 0,
        soldAndBought: 0,
        blockedNights: 0,
        revenue: [],
        realisedMargin: [],
        pipelineMargin: [],
        realisedPercent: null,
        unpriced: 0,
        revenuePurse: new Purse(),
        realisedPurse: new Purse(),
        pipelinePurse: new Purse(),
        realisedRevenue: new Purse(),
      };
      rows.set(night.clientId, row);
    }
    if (sold(night)) {
      row.soldNights += 1;
      if (held(night)) row.soldAndBought += 1;
      row.revenuePurse.add(night.sellPriceCents, night.sellCurrency);
    } else {
      row.blockedNights += 1;
    }
    const hasBoth = night.buyPriceCents !== null && night.sellPriceCents !== null && night.buyCurrency && night.sellCurrency;
    const cost = hasBoth ? costInSellCurrency(night, rates) : null;
    if (cost === null) {
      if (sold(night)) row.unpriced += 1;
      continue;
    }
    const margin = night.sellPriceCents! - cost.cents;
    if (held(night) && sold(night)) {
      row.realisedPurse.add(margin, night.sellCurrency);
      row.realisedRevenue.add(night.sellPriceCents, night.sellCurrency);
    } else if (sold(night)) {
      row.pipelinePurse.add(margin, night.sellCurrency);
    }
  }
  return [...rows.values()]
    .map(({ revenuePurse, realisedPurse, pipelinePurse, realisedRevenue, ...row }) => {
      const margin = realisedPurse.total;
      const base = realisedRevenue.total;
      const percent = margin.length === 1 && base.length === 1 && margin[0]!.currency === base[0]!.currency && base[0]!.cents > 0 ? margin[0]!.cents / base[0]!.cents : null;
      return { ...row, revenue: revenuePurse.total, realisedMargin: margin, pipelineMargin: pipelinePurse.total, realisedPercent: percent };
    })
    .sort((a, b) => b.soldNights - a.soldNights || b.blockedNights - a.blockedNights || a.clientName.localeCompare(b.clientName));
}

// ---------------------------------------------------------------------------
// The headline numbers, for the top of a screen
// ---------------------------------------------------------------------------

export type EventSummary = {
  roomNights: number;
  rooms: number;
  bought: number;
  onOption: number;
  sold: number;
  blocked: number;
  /** Nights that *read* as requested: someone is asking and nobody holds them. */
  requested: number;
  /**
   * Nights where a client is asking for something another client already holds.
   * This is the contention §4.3 exists to make measurable — the number that
   * drives the push to acquire more.
   */
  contested: number;
  short: number;
  long: number;
  bySeverity: Record<Severity, number>;
};

export function summarise(nights: NightRecord[], today = todayDay()): EventSummary {
  const slots = new Set<string>();
  const bySeverity: Record<Severity, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
  let bought = 0;
  let onOption = 0;
  let soldCount = 0;
  let blocked = 0;
  let requested = 0;
  let contested = 0;
  let short = 0;
  let long = 0;

  for (const night of nights) {
    slots.add(night.slotId);
    if (night.acquisitionState === "BOUGHT") bought += 1;
    if (night.acquisitionState === "OPTION") onOption += 1;
    if (night.salesState === "SOLD") soldCount += 1;
    if (night.salesState === "BLOCKED") blocked += 1;
    if (displayedSalesState(night.salesState, night.requestedBy.length) === "REQUESTED") {
      requested += 1;
    }
    if (night.requestedBy.some((client) => client.id !== night.clientId)) {
      contested += 1;
    }
    if (hardHold(night) && !held(night)) short += 1;
    if (held(night) && !hardHold(night)) long += 1;

    const { severity } = positionOf(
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
    bySeverity[severity] += 1;
  }

  return {
    roomNights: nights.length,
    rooms: slots.size,
    bought,
    onOption,
    sold: soldCount,
    blocked,
    requested,
    contested,
    short,
    long,
    bySeverity,
  };
}
