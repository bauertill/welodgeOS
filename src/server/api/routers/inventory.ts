import { unitWords, type RoomKind } from "~/lib/room-kind";
import { TRPCError } from "@trpc/server";
import { logAudit } from "~/server/audit";
import { z } from "zod";
import type { Prisma } from "generated/prisma";

import { addDays, dayKey, eachNight, nightsBetween } from "~/lib/dates";
import { formatDay, formatMoney } from "~/lib/format";
import {
  acquisitionLabels,
  acquisitionTarget,
  actionFields,
  actionLabels,
  allowedAcquisitionMoves,
  allowedSalesMoves,
  salesLabels,
  needsBuyPrice,
  needsSellPrice,
  salesTarget,
  type InventoryAction,
} from "~/lib/inventory";
import { positionOf } from "~/lib/position";
import { blockClient, blockKind, type BlockNight } from "~/lib/stock-blocks";
import { guestName, isPlaceholderName } from "~/lib/rooming";
import { readinessOf } from "~/lib/inspections";
import { coveredIds } from "~/lib/finance";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { ensureBlockTasks } from "~/server/block-task";
import { guestsOf, settleExtensions } from "~/server/rooming";
import { settleAcquireTasks } from "~/server/acquire";
import {
  axisOf,
  describeRoom,
  flatten,
  type LoadedNight,
  type NightSnapshot,
  nightInclude,
  snapshotNight,
  snapshotToFields,
} from "~/server/inventory";

/**
 * Phase 2 — acquisition and sales at the grain the business actually operates
 * at: one room slot on one calendar date (doc §4).
 *
 * Two things about this router are the whole point:
 *
 *  - **Nothing here is single-record.** Every mutation applies a transition to a
 *    *rectangle* — a set of slots crossed with a date range — atomically. It
 *    applies wholly or it fails wholly, with a per-night explanation of what
 *    blocked it (doc §4.8).
 *  - **Nothing here changes state silently.** Every applied change appends a
 *    ledger entry (invariant §4.5.8), and an expired deadline is flagged rather
 *    than acted on (doc §2.4).
 */

const ACTIONS = Object.keys(actionLabels) as [InventoryAction, ...InventoryAction[]];

/** Everything an action might need. Which of these are required is per action. */
/**
 * Everything an action might need. Which of these are required is per action.
 * A detail left out keeps what each night already has; `null` clears it on
 * purpose (doc §4.8) — so adding a note never wipes a price.
 */
const attributes = z.object({
  supplierRef: z.string().nullable().optional(),
  optionExpiry: z.date().optional(),
  buyPriceCents: z.number().int().min(0).nullable().optional(),
  buyCurrency: z.string().length(3).optional(),
  acquisitionOwnerId: z.string().nullable().optional(),
  acquisitionNotes: z.string().nullable().optional(),

  clientId: z.string().optional(),
  clientRef: z.string().nullable().optional(),
  blockExpiry: z.date().optional(),
  dueDate: z.date().nullable().optional(),
  sellPriceCents: z.number().int().min(0).nullable().optional(),
  sellCurrency: z.string().length(3).optional(),
  salesOwnerId: z.string().nullable().optional(),
  salesNotes: z.string().nullable().optional(),
  /**
   * The client's sales request these nights belong to (doc §4.11). Left out,
   * nights already tied to a request stay tied to it.
   */
  salesRequestId: z.string().optional(),
  /**
   * The signed contracts the nights fall under (doc §7.1): with the supplier
   * when buying, with the client when selling. Left out, nights keep theirs.
   */
  acquisitionContractId: z.string().optional(),
  salesContractId: z.string().optional(),
});

/**
 * Refuses the operation, naming exactly which nights stopped it. The legacy
 * add-on failed the entire dataset on one bad row and highlighted it red; we
 * refuse the operation only, and explain it (doc §11.2, §4.8).
 */
function refuse(problems: Problem[]): never {
  const lines = collapse(problems);
  const shown = lines.slice(0, 12);
  const rest = lines.length - shown.length;
  throw new TRPCError({
    code: "BAD_REQUEST",
    message: [
      "Nothing was changed. These nights would break a rule:",
      ...shown,
      ...(rest > 0 ? [`…and ${rest} more.`] : []),
    ].join("\n"),
  });
}

/** Actions that only touch the nights that have the thing they act on; the rest of a selection is skipped. */
const skipsEmpty: Partial<Record<string, (night: { salesState: string; acquisitionState: string }) => boolean>> = {
  RELEASE_HOLD: (night) => night.salesState === "BLOCKED" || night.salesState === "SOLD",
  CANCEL_SALE: (night) => night.salesState === "SOLD",
  EXTEND_BLOCK: (night) => night.salesState === "BLOCKED",
  EXTEND_OPTION: (night) => night.acquisitionState === "OPTION",
};

/** One night, one reason it cannot be changed. */
type Problem = { room: string; date: Date; reason: string };

/**
 * Twenty-one identical lines for one room is a wall, not an explanation. Runs
 * of consecutive nights that fail for the same reason collapse into a single
 * line naming the range — the same per-night truth, said once.
 */
function collapse(problems: Problem[]): string[] {
  const groups = new Map<string, Problem[]>();
  for (const problem of problems) {
    const key = `${problem.room}|${problem.reason}`;
    const list = groups.get(key);
    if (list) list.push(problem);
    else groups.set(key, [problem]);
  }

  const lines: string[] = [];
  for (const group of groups.values()) {
    const dates = group
      .map((problem) => problem.date)
      .sort((a, b) => a.getTime() - b.getTime());

    let runStart = dates[0]!;
    let runEnd = dates[0]!;
    const flush = () => {
      const nights = nightsBetween(runStart, runEnd) + 1;
      const when =
        nights === 1
          ? formatDay(runStart)
          : `${formatDay(runStart)} – ${formatDay(runEnd)} (${nights} nights)`;
      lines.push(`${group[0]!.room} · ${when} — ${group[0]!.reason}`);
    };

    for (const date of dates.slice(1)) {
      if (nightsBetween(runEnd, date) === 1) {
        runEnd = date;
      } else {
        flush();
        runStart = date;
        runEnd = date;
      }
    }
    flush();
  }

  // Rooms are read in numeric order on the stock sheet, so they are listed in
  // that order here too.
  return lines.sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
}

/** A night just outside the sheet's window, as much as is needed to tell whether a stay continues. */
type EdgeNight = Omit<BlockNight, "severity"> & {
  /**
   * Where the stay really begins or ends when it carries on past the window (the owner, 2026-12-16:
   * "Check-in and check-out dates info don't make sense"): its first night, before the window, or
   * its check-out day, after it. Null when it runs further than a year past the window.
   */
  stayFrom?: string | null;
  stayUntil?: string | null;
};

/**
 * Every room of a property on the event's list is on the stock sheet from the
 * start (doc §3.6); a night only comes into being the first time something
 * happens on it. This adds the nights a change touches that do not exist yet,
 * as nothing started — the change then applies to them in the same step, and
 * its ledger entry is the record. A night with nothing on it is the same as
 * no night, so adding one is not recorded on its own.
 */
async function addMissingNights(
  tx: Prisma.TransactionClient,
  input: {
    eventId: string;
    slotIds: string[];
    nights: Date[];
    present: { slotId: string; date: Date }[];
    actorId: string;
  },
) {
  const have = new Set(input.present.map((night) => `${night.slotId}|${dayKey(night.date)}`));
  const slots = await tx.roomSlot.findMany({
    where: { id: { in: input.slotIds } },
    include: { category: { include: { property: { select: { id: true, name: true } } } } },
  });

  const missing = slots.flatMap((slot) =>
    input.nights
      .filter((date) => !have.has(`${slot.id}|${dayKey(date)}`))
      .map((date) => ({ slot, date })),
  );
  if (missing.length === 0) return 0;

  // Only the rooms of a property on this event's list (doc §3.6).
  const propertyIds = [...new Set(missing.map(({ slot }) => slot.category.propertyId))];
  const listed = await tx.scoutingEntry.findMany({
    where: { eventId: input.eventId, propertyId: { in: propertyIds } },
    select: { propertyId: true },
  });
  const onList = new Set(listed.map((entry) => entry.propertyId));
  const off = missing.find(({ slot }) => !onList.has(slot.category.propertyId));
  if (off) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Nothing was changed. ${off.slot.category.property.name} is not on this event's Properties list, so its rooms cannot be used for it.`,
    });
  }

  await tx.roomNight.createMany({
    data: missing.map(({ slot, date }) => ({ slotId: slot.id, eventId: input.eventId, date })),
    skipDuplicates: true,
  });
  return missing.length;
}

/**
 * The rooms on the stock sheet (doc §3.6): every room of every room category
 * of the properties on the event's list — Rejected ones left out — numbered
 * 1 to the category's count. A room's identity is kept as a slot, made here
 * the first time it is needed and reused across events (doc §2.1).
 */
async function listedSlots(
  db: Prisma.TransactionClient,
  input: { eventId: string; propertyId?: string; categoryId?: string; minStars?: number },
) {
  const entries = await db.scoutingEntry.findMany({
    where: {
      eventId: input.eventId,
      status: { not: "REJECTED" },
      propertyId: input.propertyId,
      property: input.minStars ? { stars: { gte: input.minStars } } : undefined,
    },
    select: {
      property: {
        select: { id: true, name: true, stars: true, categories: { where: { id: input.categoryId, unitCount: { gt: 0 } }, select: { id: true, unitCount: true } } },
      },
    },
  });
  return { slots: await slotsOf(db, entries.flatMap((entry) => entry.property.categories)), properties: entries.map(({ property: { categories: _, ...property } }) => property) };
}

/** The rooms of these categories, made the first time they are needed. */
async function slotsOf(db: Prisma.TransactionClient, categories: { id: string; unitCount: number }[]) {
  if (categories.length === 0) return [];
  await db.roomSlot.createMany({
    data: categories.flatMap((category) =>
      Array.from({ length: category.unitCount }, (_, i) => ({ categoryId: category.id, slotNumber: i + 1 })),
    ),
    skipDuplicates: true,
  });
  const slots = await db.roomSlot.findMany({
    where: { categoryId: { in: categories.map((category) => category.id) } },
    include: { category: { include: { property: { select: { id: true, name: true, stars: true } } } } },
  });
  // A room beyond a lowered count is shown only while it has nights here.
  return slots.filter((slot) => slot.slotNumber <= slot.category.unitCount);
}

/** What one change to inventory says: which nights, what to do, and with what (doc §4.8). */
export const changeInput = attributes.extend({
  eventId: z.string(),
  slotIds: z.array(z.string()).min(1, "Pick at least one room"),
  checkIn: z.date(),
  checkOut: z.date(),
  action: z.enum(ACTIONS),
  reason: z.string().optional(),
  /** No longer needed — nights a change touches are always added (doc §3.6). Accepted and ignored. */
  addMissing: z.boolean().optional(),
});

export type ChangeInput = z.infer<typeof changeInput>;

/**
 * Applies one change to a rectangle of room-nights, inside the caller's
 * transaction: every rule checked night by night, all or nothing, and a
 * ledger entry written (doc §4.8, §4.5.8). The stock sheet and a sales
 * request (doc §4.11) both change inventory through here and nowhere else, so
 * neither can apply a rule the other does not.
 */
export async function applyInventoryChange(tx: Prisma.TransactionClient, actorId: string, input: ChangeInput) {
      const { action, eventId, slotIds, checkIn, checkOut, reason } = input;

      const nightCount = nightsBetween(checkIn, checkOut);
      if (nightCount === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Check-out must be after check-in. A stay from 10-Jul to 11-Jul is one night; check-out day is never a night.",
        });
      }

      const inRange = {
        eventId,
        slotId: { in: slotIds },
        date: { gte: checkIn, lt: checkOut },
      };
      const expected = slotIds.length * nightCount;
      const present = await tx.roomNight.findMany({
        where: inRange,
        select: { slotId: true, date: true },
      });

      // A room's nights come into being the first time something happens on
      // them (doc §3.6): whatever part of the selection has none yet is added,
      // as nothing started, and the change applies to all of it.
      let added = 0;
      if (present.length !== expected) {
        added = await addMissingNights(tx, {
          eventId,
          slotIds,
          nights: eachNight(checkIn, checkOut),
          present,
          actorId: actorId,
        });
      }

      const loaded = await tx.roomNight.findMany({
        where: inRange,
        include: nightInclude,
        orderBy: [{ slotId: "asc" }, { date: "asc" }],
      });
      // Releasing, cancelling or extending acts on what is there (the owner, 2026-12-07: "when i
      // highlight an entire booking, even if it has different dates… If im releasing of course its
      // only that which we have blocked"): the empty nights a rectangle takes in around a booking
      // with ragged dates are left out, not refused. Only when none of them has it is it refused.
      const onlyThose = skipsEmpty[action];
      const relevant = onlyThose ? loaded.filter(onlyThose) : loaded;
      const nights = relevant.length ? relevant : loaded;
      const skipped = loaded.length - nights.length;

      const problems: Problem[] = [];
      const client = input.clientId
        ? await tx.client.findUnique({ where: { id: input.clientId } })
        : null;
      if (input.clientId && !client) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "No such client." });
      }
      if (input.salesRequestId) {
        if (action !== "REQUEST" && action !== "BLOCK" && action !== "SELL") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Only a request, a block or a sale is recorded against a sales request." });
        }
        const salesRequest = await tx.salesRequest.findUnique({
          where: { id: input.salesRequestId },
          select: { clientId: true, eventId: true },
        });
        // A client's nights only ever belong to that client's own request, for this event.
        if (!salesRequest || salesRequest.clientId !== input.clientId || salesRequest.eventId !== eventId) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Nothing was changed. That sales request is not this client's, for this event.",
          });
        }
      }

      // Everything starts from the sales request (the owner, 2026-11-24: "if a
      // client has rooms sold there HAS to be a sales request"): a block or a
      // sale names the client's request, unless every night is already on one of theirs.
      if ((action === "BLOCK" || action === "SELL") && !input.salesRequestId && !nights.every((night) => night.salesRequestId && night.clientId === input.clientId)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Nothing was changed. Rooms are only blocked or sold on a sales request — choose the client's request for this event, or make one first.",
        });
      }

      const need = (value: unknown, message: string) => {
        if (value === undefined || value === null || value === "") {
          throw new TRPCError({ code: "BAD_REQUEST", message });
        }
      };

      // --- Per-action validation ------------------------------------------

      const acquisitionTo = acquisitionTarget[action];
      const salesTo = salesTarget[action];

      if (action === "TAKE_OPTION") {
        // Invariant §4.5.4 — an option without a deadline is invalid.
        need(
          input.optionExpiry,
          "Give the option deadline. An option without one is invisible to every deadline report.",
        );
      }
      if (action === "BLOCK") {
        need(input.clientId, "Say which client is blocking these nights.");
        // Invariant §4.5.4, and the change from the sheet recorded in §4.2:
        // a block with no expiry is inventory frozen for free.
        need(
          input.blockExpiry,
          "Give the client's deadline. A block without one is inventory frozen for free, and invisible to every deadline report.",
        );
      }
      if (action === "SELL" || action === "REQUEST" || action === "WITHDRAW_REQUEST") {
        need(input.clientId, "Say which client this is for.");
      }
      if (action === "EXTEND_OPTION") need(input.optionExpiry, "Give the option's new date.");
      if (action === "EXTEND_BLOCK") need(input.blockExpiry, "Give the new deadline.");
      if (action === "REPRICE_BUY") {
        need(input.buyPriceCents, "Give the price we pay per night.");
        need(input.buyCurrency, "Say which currency that is in.");
      }
      if (action === "REPRICE_SELL") {
        need(input.sellPriceCents, "Give the price the client pays per night.");
        need(input.sellCurrency, "Say which currency that is in.");
      }
      if (action === "REASSIGN_ACQUISITION_OWNER") {
        need(input.acquisitionOwnerId, "Pick the rep who takes over with the supplier.");
      }
      if (action === "REASSIGN_SALES_OWNER") {
        need(input.salesOwnerId, "Pick the rep who takes over with the client.");
      }

      // A night bought, blocked or sold without its price is a payment
      // nobody can plan for (doc §4.1, §4.2). Left empty is fine only where
      // every night already carries one — for the same client, on the sales side.
      // Nights already bought (or already sold to this client) keep their price: amending
      // their notes or reference needs no price typed again (Ami's feedback, 2026-10-25).
      if (needsBuyPrice.includes(action)) {
        const priced =
          input.buyPriceCents != null ||
          (input.buyPriceCents === undefined && nights.every((night) => night.buyPriceCents !== null || night.acquisitionState === acquisitionTarget[action]));
        if (!priced) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Give the price we pay per night. A night marked bought needs its price, so what we owe the supplier is known.",
          });
        }
      }
      if (needsSellPrice.includes(action)) {
        const priced =
          input.sellPriceCents != null ||
          (input.sellPriceCents === undefined &&
            nights.every((night) => night.clientId === input.clientId && (night.sellPriceCents !== null || night.salesState === salesTarget[action])));
        if (!priced) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Give the price the client pays per night. A night ${action === "BLOCK" ? "blocked" : "sold"} for a client needs its agreed price.`,
          });
        }
      }
      // The contract nights are bought or sold under (doc §7.1) is optional —
      // since 2026-10-02 buying and selling no longer wait for it. When one is
      // given it must be with this hotel or client, for this event.
      if (input.acquisitionContractId) {
        const contract = await tx.contract.findUnique({ where: { id: input.acquisitionContractId }, include: { alsoCovers: { select: { id: true } } } });
        const hotels = new Set(nights.map((night) => night.slot.category.property.id));
        // A contract may cover several of one provider's properties (doc §7.1).
        const covered = new Set(contract ? coveredIds(contract) : []);
        if (!contract || contract.party !== "SUPPLIER" || contract.eventId !== eventId || [...hotels].some((hotel) => !covered.has(hotel))) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Nothing was changed. That supplier contract is not with this hotel, for this event.",
          });
        }
      }
      if (input.salesContractId) {
        const contract = await tx.contract.findUnique({ where: { id: input.salesContractId } });
        const holder = input.clientId ?? (new Set(nights.map((night) => night.clientId)).size === 1 ? nights[0]?.clientId : null);
        if (!contract || contract.party !== "CLIENT" || contract.eventId !== eventId || contract.clientId !== holder) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Nothing was changed. That client contract is not this client's, for this event.",
          });
        }
      }

      if (action === "UPDATE_SUPPLIER_DETAILS" || action === "UPDATE_CLIENT_DETAILS") {
        const keys =
          action === "UPDATE_SUPPLIER_DETAILS"
            ? (["supplierRef", "buyPriceCents", "acquisitionOwnerId", "acquisitionNotes", "acquisitionContractId"] as const)
            : (["clientRef", "dueDate", "sellPriceCents", "salesOwnerId", "salesNotes", "salesContractId"] as const);
        if (keys.every((key) => input[key] === undefined)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Nothing to change — fill in what should change. Everything left empty stays as it is." });
        }
        if (input.buyPriceCents === null) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "A price cannot be taken off here. Give the new price instead." });
        }
        if (action === "UPDATE_CLIENT_DETAILS" && input.sellPriceCents === null) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "A price cannot be taken off here. Give the new price instead." });
        }
      }

      for (const night of nights) {
        const where = describeRoom(night);
        const fail = (reason: string) =>
          problems.push({ room: where, date: night.date, reason });

        if (acquisitionTo) {
          const from = night.acquisitionState;
          if (
            from !== acquisitionTo &&
            !allowedAcquisitionMoves[from].includes(acquisitionTo)
          ) {
            fail(
              from === "NONE" && acquisitionTo === "RELEASED"
                ? // Ami, 2026-10-25: rooms never bought are not released — they are removed.
                  "was never bought, so there is nothing to release. To take these rooms off the hotel, use “Change” beside the number of rooms on the room type's row."
                : `cannot go from ${acquisitionLabels[from].toLowerCase()} to ${acquisitionLabels[acquisitionTo].toLowerCase()}.`,
            );
          }
        }

        if (salesTo) {
          const from = night.salesState;
          if (from !== salesTo && !allowedSalesMoves[from].includes(salesTo)) {
            fail(
              `cannot go from ${salesLabels[from].toLowerCase()} to ${salesLabels[salesTo].toLowerCase()}.`,
            );
          }
          // Invariant §4.5.1 — at most one hard hold per room-night.
          if (
            (salesTo === "BLOCKED" || salesTo === "SOLD") &&
            (night.salesState === "BLOCKED" || night.salesState === "SOLD") &&
            night.clientId !== input.clientId
          ) {
            fail(
              `already ${salesLabels[night.salesState].toLowerCase()} to ${night.client?.name ?? "another client"}. A night can carry only one client hold.`,
            );
          }
        }

        if (action === "RELEASE_HOLD" && night.salesState === "NONE") {
          fail("no client hold to release.");
        }
        if (action === "CANCEL_SALE" && night.salesState !== "SOLD") {
          fail("not sold, so there is no sale to cancel.");
        }
        if (action === "EXTEND_OPTION" && night.acquisitionState !== "OPTION") {
          fail(
            `${acquisitionLabels[night.acquisitionState].toLowerCase()}, so there is no option to extend.`,
          );
        }
        if (action === "EXTEND_BLOCK" && night.salesState !== "BLOCKED") {
          fail(
            `${salesLabels[night.salesState].toLowerCase()}, so there is no block to extend.`,
          );
        }
        if (
          (action === "REPRICE_SELL" || action === "UPDATE_CLIENT_DETAILS") &&
          night.salesState !== "BLOCKED" &&
          night.salesState !== "SOLD"
        ) {
          fail(
            action === "REPRICE_SELL"
              ? "no client holds it, so there is nothing to price."
              : "no client holds it, so there are no client details to change.",
          );
        }
        if (
          action === "WITHDRAW_REQUEST" &&
          !night.requests.some((request) => request.clientId === input.clientId)
        ) {
          fail(`${client?.name ?? "that client"} has no request on this night.`);
        }
      }

      if (problems.length) refuse(problems);

      // --- Apply ------------------------------------------------------------

      const ids = nights.map((night) => night.id);
      const axis = axisOf(action);
      // A bulk operation rarely starts from one state, so the ledger records
      // every state these nights were actually in.
      const priorStates = [
        ...new Set(
          nights.map((night) =>
            axis === "ACQUISITION"
              ? acquisitionLabels[night.acquisitionState]
              : salesLabels[night.salesState],
          ),
        ),
      ].join(", ");

      const data = buildUpdate(action, input);
      const period = `${formatDay(checkIn)} – ${formatDay(checkOut)}`;
      const roomCount = new Set(nights.map((night) => night.slotId)).size;
      const rooms = `${roomCount} ${roomCount === 1 ? "room" : "rooms"}`;

      // A request is a claim on a *different* table (`RoomNightRequest`), not
      // a field on the night itself — nothing here to snapshot, so undo isn't
      // offered for these two actions rather than only half-restoring state.
      const isRequestAction = action === "REQUEST" || action === "WITHDRAW_REQUEST";
      const beforeSnapshot: NightSnapshot[] | null = isRequestAction
        ? null
        : nights.map((night) => snapshotNight(night));

      // A currency with no amount behind it is noise, so it only travels with
      // a price (invariant §4.5.9).
      const requestData = {
        ...(input.salesRequestId !== undefined && { salesRequestId: input.salesRequestId }),
        clientRef: keepText(input.clientRef),
        ...keepPrice(input.sellPriceCents, input.sellCurrency, "sellPriceCents", "sellCurrency"),
        notes: keepText(input.salesNotes),
        ownerId: input.salesOwnerId,
      };

      {
        if (action === "REQUEST") {
          // A request is a claim, not a hold — many clients may hold one on the
          // same night, and asking twice is the same claim (doc §4.3). Done in two
          // statements however many nights, not one per night: a large offer asked
          // for thousands and ran past the transaction's minute (2026-12-01).
          await tx.roomNightRequest.updateMany({
            where: { roomNightId: { in: ids }, clientId: input.clientId! },
            data: requestData,
          });
          await tx.roomNightRequest.createMany({
            data: ids.map((roomNightId) => ({
              roomNightId,
              clientId: input.clientId!,
              ...requestData,
              clientRef: requestData.clientRef ?? null,
              notes: requestData.notes ?? null,
              ownerId: requestData.ownerId ?? null,
            })),
            skipDuplicates: true,
          });
        } else if (action === "WITHDRAW_REQUEST") {
          await tx.roomNightRequest.deleteMany({
            where: { roomNightId: { in: ids }, clientId: input.clientId! },
          });
        } else {
          await tx.roomNight.updateMany({ where: { id: { in: ids } }, data });
          // A night passing to another client does not keep the last client's
          // reference, price, notes or rep: what was not given is cleared there.
          if (action === "BLOCK" || action === "SELL") {
            const passed = nights.filter((night) => night.clientId !== input.clientId).map((night) => night.id);
            const reset = {
              ...(input.salesContractId === undefined && { salesContractId: null }),
              ...(input.clientRef === undefined && { clientRef: null }),
              ...(input.dueDate === undefined && { dueDate: null }),
              ...(input.sellPriceCents === undefined && { sellPriceCents: null, sellCurrency: null }),
              ...(input.salesOwnerId === undefined && { salesOwnerId: null }),
              ...(input.salesNotes === undefined && { salesNotes: null }),
            };
            if (passed.length && Object.keys(reset).length) {
              await tx.roomNight.updateMany({ where: { id: { in: passed } }, data: reset });
            }
          }
          // A night that passes to another client — a cancelled sale taken by
          // someone else — cannot stay tied to the first client's request.
          if ((action === "BLOCK" || action === "SELL") && input.salesRequestId === undefined) {
            await tx.roomNight.updateMany({
              where: { id: { in: ids }, salesRequest: { clientId: { not: input.clientId } } },
              data: { salesRequestId: null },
            });
          }
        }

        // What the change did, field by field — so an overwrite says what it overwrote.
        const after = isRequestAction
          ? []
          : await tx.roomNight.findMany({ where: { id: { in: ids } }, include: nightInclude });
        const details = isRequestAction ? null : describeChanges(nights, after);

        await tx.ledgerEntry.create({
          data: {
            eventId,
            actorId: actorId,
            axis,
            details,
            fromState: priorStates,
            toState: acquisitionTo
              ? acquisitionLabels[acquisitionTo]
              : salesTo
                ? salesLabels[salesTo]
                : null,
            nightCount: ids.length,
            summary: `${actionLabels[action]} — ${rooms} × ${nightCount} ${nightCount === 1 ? "night" : "nights"}, ${period}${client ? `, ${client.name}` : ""}.`,
            reason: reason?.trim() || null,
            undoable: !isRequestAction,
            beforeSnapshot: beforeSnapshot ?? undefined,
            nights: { connect: ids.map((id) => ({ id })) },
          },
        });
      }

      // Nights sold to a client may be the extra nights their rooming list asked for (doc §6.9).
      if (action === "SELL" && input.clientId) await settleExtensions(tx, eventId, input.clientId, actorId);

      // Rooms bought (or sold already bought): an acquire task left with nothing to buy is done (2026-11-27).
      if (acquisitionTarget[action] === "BOUGHT" || salesTarget[action] === "SOLD") {
        const touched = await tx.roomSlot.findMany({ where: { id: { in: slotIds } }, select: { category: { select: { propertyId: true } } } });
        await settleAcquireTasks(tx, { eventId, propertyIds: [...new Set(touched.map((slot) => slot.category.propertyId))], actorId });
      }

      return { nights: ids.length, rooms: roomCount, added, skipped };
}

type Period = { checkIn: Date; checkOut: Date; priceCents: number; currency: string };

/** Refuses periods that do not run from check-in to check-out, one after another. */
export function checkPeriods(periods: Period[], checkIn: Date, checkOut: Date) {
  const sorted = [...periods].sort((a, b) => a.checkIn.getTime() - b.checkIn.getTime());
  const joined = sorted.every((period, i) => period.checkOut > period.checkIn && (i === 0 || period.checkIn.getTime() === sorted[i - 1]!.checkOut.getTime()));
  if (!joined || sorted[0]!.checkIn.getTime() !== checkIn.getTime() || sorted.at(-1)!.checkOut.getTime() !== checkOut.getTime()) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Nothing was changed. The rate periods must run from check-in to check-out, each starting where the one before ends.",
    });
  }
}

/**
 * Applies one change period by period, each with its own price per night — the
 * buy price or the sell price, whichever the action sets — inside the caller's
 * transaction, so it all holds or none of it does.
 */
export async function applyByPeriod(tx: Prisma.TransactionClient, actorId: string, change: ChangeInput, periods: Period[]) {
  const buySide = actionFields[change.action].includes("buyPrice");
  let nights = 0;
  let added = 0;
  for (const period of [...periods].sort((a, b) => a.checkIn.getTime() - b.checkIn.getTime())) {
    const outcome = await applyInventoryChange(tx, actorId, {
      ...change,
      checkIn: period.checkIn,
      checkOut: period.checkOut,
      ...(buySide
        ? { buyPriceCents: period.priceCents, buyCurrency: period.currency }
        : { sellPriceCents: period.priceCents, sellCurrency: period.currency }),
    });
    nights += outcome.nights;
    added += outcome.added;
  }
  return { nights, rooms: change.slotIds.length, added };
}

export const inventoryRouter = createTRPCRouter({
  /**
   * The properties, categories and slots this event has inventory in — what the
   * bulk-action picker offers as the rows of a rectangle.
   */
  structure: protectedProcedure
    .input(z.object({ eventId: z.string() }))
    .query(async ({ ctx, input }) => {
      const slots = await ctx.db.roomSlot.findMany({
        where: { roomNights: { some: { eventId: input.eventId } } },
        include: {
          category: {
            include: { property: { select: { id: true, name: true } } },
          },
          _count: {
            select: { roomNights: { where: { eventId: input.eventId } } },
          },
        },
        orderBy: [{ categoryId: "asc" }, { slotNumber: "asc" }],
      });

      // The nights a category actually covers. A form that defaults to the
      // event's own dates asks for nights that may not be in inventory, so the
      // first attempt always fails; this makes the default the truth.
      const spans = await ctx.db.roomNight.groupBy({
        by: ["slotId"],
        where: { eventId: input.eventId },
        _min: { date: true },
        _max: { date: true },
      });
      const spanBySlot = new Map(spans.map((span) => [span.slotId, span]));

      const properties = new Map<
        string,
        {
          id: string;
          name: string;
          categories: {
            id: string;
            name: string;
            kind: RoomKind;
            sortOrder: number;
            unitCount: number;
            /** The first night this category has inventory on. */
            firstNight: Date | null;
            /** The day after its last night, ready to use as a check-out. */
            lastCheckOut: Date | null;
            slots: { id: string; slotNumber: number; nightCount: number }[];
          }[];
        }
      >();

      for (const slot of slots) {
        const property = slot.category.property;
        const entry = properties.get(property.id) ?? {
          id: property.id,
          name: property.name,
          categories: [],
        };
        let category = entry.categories.find((c) => c.id === slot.categoryId);
        if (!category) {
          category = {
            id: slot.category.id,
            name: slot.category.name,
            kind: slot.category.kind,
            sortOrder: slot.category.sortOrder,
            unitCount: slot.category.unitCount,
            firstNight: null,
            lastCheckOut: null,
            slots: [],
          };
          entry.categories.push(category);
        }
        category.slots.push({
          id: slot.id,
          slotNumber: slot.slotNumber,
          nightCount: slot._count.roomNights,
        });

        const span = spanBySlot.get(slot.id);
        if (span?._min.date && span._max.date) {
          if (!category.firstNight || span._min.date < category.firstNight) {
            category.firstNight = span._min.date;
          }
          const checkOut = addDays(span._max.date, 1);
          if (!category.lastCheckOut || checkOut > category.lastCheckOut) {
            category.lastCheckOut = checkOut;
          }
        }
        properties.set(property.id, entry);
      }

      return [...properties.values()]
        .map((property) => ({
          ...property,
          categories: property.categories.sort(
            (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
          ),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    }),

  /**
   * Whether any night in a rectangle already carries acquisition- or
   * sales-side data, so the form can ask "an entry already exists for this
   * period — update it?" before a bulk action quietly overwrites it (doc §4).
   */
  existingActivity: protectedProcedure
    .input(
      z.object({
        eventId: z.string(),
        slotIds: z.array(z.string()).min(1),
        checkIn: z.date(),
        checkOut: z.date(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const nights = await ctx.db.roomNight.findMany({
        where: {
          eventId: input.eventId,
          slotId: { in: input.slotIds },
          date: { gte: input.checkIn, lt: input.checkOut },
        },
        select: { acquisitionState: true, salesState: true },
      });

      return {
        acquisitionActive: nights.filter((n) => n.acquisitionState !== "NONE")
          .length,
        salesActive: nights.filter((n) => n.salesState !== "NONE").length,
      };
    }),

  /** The audit trail: who changed what, when, and why (doc §4.7). */
  ledger: protectedProcedure
    .input(z.object({ eventId: z.string(), limit: z.number().min(1).max(200).default(50) }))
    .query(async ({ ctx, input }) => {
      const entries = await ctx.db.ledgerEntry.findMany({
        where: { eventId: input.eventId },
        orderBy: { createdAt: "desc" },
        take: input.limit,
        select: {
          id: true,
          createdAt: true,
          summary: true,
          reason: true,
          details: true,
          fromState: true,
          nightCount: true,
          undoable: true,
          undoneAt: true,
          actor: { select: { name: true, email: true } },
        },
      });
      // An entry already undone offers no second undo.
      return entries.map(({ undoneAt, ...entry }) => ({
        ...entry,
        undoable: entry.undoable && !undoneAt,
        undone: Boolean(undoneAt),
      }));
    }),

  /**
   * §4.8 — the core mutation. Applies one transition to a rectangle of slots ×
   * nights, atomically, refusing the whole operation and naming the nights that
   * would break an invariant.
   */
  applyChange: protectedProcedure
    .input(
      changeInput.extend({
        /**
         * Different rates for different dates (doc §4.8): a pre rate, the event
         * rate, a post rate. Together they run from check-in to check-out; each
         * is applied with its own price per night.
         */
        periods: z
          .array(z.object({ checkIn: z.date(), checkOut: z.date(), priceCents: z.number().int().min(0), currency: z.string().length(3) }))
          .max(20)
          .optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      // One transaction from start to finish, so a change that is refused
      // leaves no half-added nights behind — however many periods it has.
      ctx.db.$transaction(
        async (tx) => {
          const { periods, ...change } = input;
          // Rooms already blocked for this client on every one of these nights:
          // amending them tells the hotel nothing new (doc §4.8, blocking task).
          const blocking = change.action === "BLOCK" && change.clientId;
          const alreadyBlocked = blocking
            ? await tx.roomNight.groupBy({
                by: ["slotId"],
                where: { eventId: change.eventId, slotId: { in: change.slotIds }, date: { gte: change.checkIn, lt: change.checkOut }, salesState: "BLOCKED", clientId: change.clientId },
                _count: { _all: true },
              })
            : [];
          let outcome;
          if (!periods?.length) outcome = await applyInventoryChange(tx, ctx.session.user.id, change);
          else {
            checkPeriods(periods, change.checkIn, change.checkOut);
            outcome = await applyByPeriod(tx, ctx.session.user.id, change, periods);
          }
          if (blocking) {
            const nights = nightsBetween(change.checkIn, change.checkOut);
            const unchanged = new Set(alreadyBlocked.filter((row) => row._count._all === nights).map((row) => row.slotId));
            await ensureBlockTasks(tx, {
              actorId: ctx.session.user.id,
              eventId: change.eventId,
              clientId: change.clientId!,
              salesRequestId: change.salesRequestId,
              slotIds: change.slotIds.filter((id) => !unchanged.has(id)),
              checkIn: change.checkIn,
              checkOut: change.checkOut,
              blockExpiry: change.blockExpiry,
            });
          }
          return outcome;
        },
        { timeout: 60_000 },
      ),
    ),

  /**
   * Rooms of one room type with the hotel, for a stay (2026-12-10: Claude may record what was
   * bought, held on option or is being negotiated — Ami: "it doesn't have access to add to the
   * inventory on the provider side"). The rooms are picked here: those the move is allowed on for
   * every night, the ones already sold or held for a client first (so a short position is covered),
   * then those on option, then by number. With `preview`, nothing changes: it says which rooms
   * would be taken. Otherwise through the same rules, ledger and undo as the stock sheet.
   */
  supplierRooms: protectedProcedure
    .input(
      z.object({
        eventId: z.string(),
        categoryId: z.string(),
        rooms: z.number().int().min(1).max(2000),
        checkIn: z.date(),
        checkOut: z.date(),
        action: z.enum(["BUY", "TAKE_OPTION", "START_NEGOTIATION"]),
        optionExpiry: z.date().optional(),
        buyPriceCents: z.number().int().min(0).optional(),
        buyCurrency: z.string().length(3).optional(),
        acquisitionContractId: z.string().optional(),
        supplierRef: z.string().max(200).optional(),
        preview: z.boolean().default(false),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(
        async (tx) => {
          const nightCount = nightsBetween(input.checkIn, input.checkOut);
          if (nightCount < 1) throw new TRPCError({ code: "BAD_REQUEST", message: "Check-out must be after check-in; check-out day is never a night." });
          if (input.action === "TAKE_OPTION" && !input.optionExpiry) throw new TRPCError({ code: "BAD_REQUEST", message: "An option needs the date the hotel holds it until." });
          if (input.action === "BUY" && input.buyPriceCents === undefined) throw new TRPCError({ code: "BAD_REQUEST", message: "Buying needs the price per night we pay." });
          const { slots } = await listedSlots(tx, { eventId: input.eventId, categoryId: input.categoryId });
          if (!slots.length) throw new TRPCError({ code: "BAD_REQUEST", message: "That room type has no rooms on this event: is its hotel on the event's Properties list, with a number of rooms?" });
          const nights = await tx.roomNight.findMany({
            where: { eventId: input.eventId, slotId: { in: slots.map((slot) => slot.id) }, date: { gte: input.checkIn, lt: input.checkOut } },
            select: { slotId: true, acquisitionState: true, salesState: true },
          });
          const target = acquisitionTarget[input.action]!;
          const fit = slots
            .map((slot) => {
              const own = nights.filter((night) => night.slotId === slot.id);
              // A night not made yet has nothing with the hotel.
              const states = [...own.map((night) => night.acquisitionState), ...(own.length < nightCount ? (["NONE"] as const) : [])];
              return {
                slot,
                allowed: states.every((state) => allowedAcquisitionMoves[state].includes(target)),
                forClient: own.filter((night) => night.salesState === "SOLD" || night.salesState === "BLOCKED").length,
                onOption: own.filter((night) => night.acquisitionState === "OPTION").length,
              };
            })
            .filter((one) => one.allowed)
            .sort((a, b) => b.forClient - a.forClient || b.onOption - a.onOption || a.slot.slotNumber - b.slot.slotNumber);
          const category = slots[0]!.category;
          const word = unitWords(category.kind)[1];
          if (fit.length < input.rooms) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `Only ${fit.length} of the ${slots.length} ${word} of ${category.name} at ${category.property.name} can be ${input.action === "BUY" ? "bought" : input.action === "TAKE_OPTION" ? "put on option" : "put in negotiation"} for every night of that stay; ${input.rooms} were asked for. Add ${word} to the room type, or change the dates.`,
            });
          }
          const picked = fit.slice(0, input.rooms);
          const plan = {
            hotel: category.property.name,
            roomType: category.name,
            [word]: picked.map((one) => one.slot.slotNumber),
            coveringClientNights: picked.reduce((sum, one) => sum + one.forClient, 0),
          };
          if (input.preview) return { preview: true, ...plan, nights: 0 };
          const outcome = await applyInventoryChange(tx, ctx.session.user.id, {
            eventId: input.eventId,
            slotIds: picked.map((one) => one.slot.id),
            checkIn: input.checkIn,
            checkOut: input.checkOut,
            action: input.action,
            ...(input.optionExpiry && { optionExpiry: input.optionExpiry }),
            ...(input.buyPriceCents !== undefined && { buyPriceCents: input.buyPriceCents, buyCurrency: input.buyCurrency }),
            ...(input.acquisitionContractId && { acquisitionContractId: input.acquisitionContractId }),
            ...(input.supplierRef && { supplierRef: input.supplierRef }),
          });
          return { preview: false, ...plan, nights: outcome.nights };
        },
        { timeout: 60_000 },
      ),
    ),

  /**
   * The first and last night anything is recorded on for the event — bought,
   * held, blocked, sold or asked for — so the stock sheet opens wide enough to
   * show all of it (the owner, 2026-11-11: "we might miss dates").
   */
  extent: protectedProcedure.input(z.object({ eventId: z.string() })).query(async ({ ctx, input }) => {
    const range = await ctx.db.roomNight.aggregate({ where: { eventId: input.eventId }, _min: { date: true }, _max: { date: true } });
    return { first: range._min.date, last: range._max.date };
  }),

  /**
   * The date-grid: every matching room-night as a cell, keyed by slot and
   * date, with its `position` already computed via `positionOf` — so there
   * is exactly one place that decides what a room-night means (doc §4, the
   * Inventory tab overhaul).
   */
  /**
   * The clients on an event's stock sheet (the owner, 2026-11-18): those
   * holding, buying or asking for any of its nights, whatever their state —
   * what the sheet's client filter offers, not every client on file.
   */
  clientsOnSheet: protectedProcedure.input(z.object({ eventId: z.string(), keep: z.string().optional() })).query(({ ctx, input }) =>
    ctx.db.client.findMany({
      where: {
        OR: [
          { roomNights: { some: { eventId: input.eventId } } },
          { requests: { some: { roomNight: { eventId: input.eventId } } } },
          // The client already chosen stays offered, so the filter never shows blank.
          ...(input.keep ? [{ id: input.keep }] : []),
        ],
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true, shortName: true },
    }),
  ),

  /**
   * Renumbers a room type's rooms in the order they were dragged into (the
   * owner, 2026-12-08: "Drag them in different order" — "we might want room 8
   * to become room 16"). The rooms shown share out the numbers they already
   * had, top to bottom, so the room dragged to the 16th place becomes #16.
   * A room is the same room renumbered: its stays, rooming list, inspections
   * and the hotel's own room number go with it, on every event.
   */
  reorderRooms: protectedProcedure
    .input(z.object({ categoryId: z.string(), slotIds: z.array(z.string()).min(1).max(2000) }))
    .mutation(async ({ ctx, input }) => {
      const category = await ctx.db.roomCategory.findUnique({
        where: { id: input.categoryId },
        select: { name: true, propertyId: true, slots: { select: { id: true, slotNumber: true } } },
      });
      if (!category) throw new TRPCError({ code: "NOT_FOUND", message: "That room type is gone." });
      const own = new Map(category.slots.map((slot) => [slot.id, slot.slotNumber]));
      if (new Set(input.slotIds).size !== input.slotIds.length || input.slotIds.some((id) => !own.has(id))) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Those rooms are not all of this room type." });
      }
      // The same numbers, handed out again in the new order — none taken from a room not shown.
      const numbers = input.slotIds.map((id) => own.get(id)!).sort((a, b) => a - b);
      const moves = input.slotIds
        .map((id, index) => ({ id, from: own.get(id)!, to: numbers[index]! }))
        .filter((move) => move.from !== move.to);
      if (!moves.length) return { ok: true, moved: 0 };
      await ctx.db.$transaction([
        // Out of the way first, so no two rooms ever hold one number (unique per room type).
        ...moves.map((move) => ctx.db.roomSlot.update({ where: { id: move.id }, data: { slotNumber: -move.to } })),
        ...moves.map((move) => ctx.db.roomSlot.update({ where: { id: move.id }, data: { slotNumber: move.to } })),
        logAudit(ctx.db, {
          actorId: ctx.session.user.id,
          entity: "Property",
          entityId: category.propertyId,
          summary: `Stock sheet: rooms of “${category.name}” renumbered — ${moves
            .sort((a, b) => a.from - b.from)
            .map((move) => `#${move.from} → #${move.to}`)
            .join(", ")}`,
        }),
      ]);
      return { ok: true, moved: moves.length };
    }),

  grid: protectedProcedure
    .input(
      z.object({
        eventId: z.string(),
        propertyId: z.string().optional(),
        categoryId: z.string().optional(),
        clientId: z.string().optional(),
        acquisitionState: z
          .enum(["NONE", "IN_PROGRESS", "OPTION", "BOUGHT", "RELEASED"])
          .optional(),
        // `REQUESTED` is never stored on a night (doc §4.3) — see `stockSheet`.
        salesState: z.enum(["NONE", "BLOCKED", "SOLD", "CANCELLED"]).optional(),
        minStars: z.number().int().min(1).max(5).optional(),
        checkIn: z.date(),
        checkOut: z.date(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const nights = await ctx.db.roomNight.findMany({
        where: {
          eventId: input.eventId,
          date: { gte: input.checkIn, lt: input.checkOut },
          slot: {
            categoryId: input.categoryId,
            category: {
              propertyId: input.propertyId,
              property: input.minStars
                ? { stars: { gte: input.minStars } }
                : undefined,
            },
          },
          acquisitionState: input.acquisitionState,
          salesState: input.salesState,
          ...(input.clientId
            ? {
                OR: [
                  { clientId: input.clientId },
                  { requests: { some: { clientId: input.clientId } } },
                ],
              }
            : {}),
        },
        include: {
          ...nightInclude,
          slot: {
            include: {
              category: {
                include: {
                  property: { select: { id: true, name: true, stars: true } },
                },
              },
            },
          },
        },
        orderBy: [{ slotId: "asc" }, { date: "asc" }],
      });

      // Every room of the properties on the event's list (doc §3.6), plus any
      // other room with nights here. Filtered by client or state, only the
      // rooms with a night that matches — "hide hotels with a status" falls
      // out of the same filter rather than a second one.
      const filtered = Boolean(input.clientId || input.acquisitionState || input.salesState);
      // Every property on the list shows, rooms or not — one with no room
      // categories yet still has its line on the sheet (doc §3.6).
      const listing = filtered ? { slots: [], properties: [] } : await listedSlots(ctx.db, input);
      const listed = listing.slots;
      const properties = new Map<
        string,
        {
          id: string;
          name: string;
          stars: number | null;
          categories: Map<
            string,
            {
              id: string;
              name: string;
              kind: RoomKind;
              sortOrder: number;
              slots: Map<string, { id: string; slotNumber: number; unitNumber: string | null; empty: boolean }>;
            }
          >;
        }
      >();

      // A room is empty when nothing is on it anywhere in the window shown:
      // no supplier or client state, and no client asking for it.
      const active = new Set(
        nights
          .filter((night) => night.acquisitionState !== "NONE" || night.salesState !== "NONE" || night.requests.length > 0)
          .map((night) => night.slotId),
      );

      for (const listedProperty of input.categoryId ? [] : listing.properties) {
        properties.set(listedProperty.id, { ...listedProperty, categories: new Map() });
      }
      for (const night of [...nights.map((night) => ({ slotId: night.slotId, slot: night.slot })), ...listed.map((slot) => ({ slotId: slot.id, slot }))]) {
        const propertyRow = night.slot.category.property;
        let property = properties.get(propertyRow.id);
        if (!property) {
          property = {
            id: propertyRow.id,
            name: propertyRow.name,
            stars: propertyRow.stars,
            categories: new Map(),
          };
          properties.set(propertyRow.id, property);
        }
        let category = property.categories.get(night.slot.categoryId);
        if (!category) {
          category = {
            id: night.slot.categoryId,
            name: night.slot.category.name,
            /** Parking spaces, not rooms (doc §3.9): said as spaces, after the rooms. */
            kind: night.slot.category.kind,
            sortOrder: night.slot.category.sortOrder,
            slots: new Map(),
          };
          property.categories.set(night.slot.categoryId, category);
        }
        if (!category.slots.has(night.slotId)) {
          category.slots.set(night.slotId, {
            id: night.slotId,
            slotNumber: night.slot.slotNumber,
            // The building's own number, when known — "202" (2026-11-27).
            unitNumber: night.slot.unitNumber,
            empty: !active.has(night.slotId),
          });
        }
      }

      const cells: Record<string, ReturnType<typeof flatten> & { position: ReturnType<typeof positionOf> }> = {};
      for (const night of nights) {
        const record = flatten(night);
        cells[`${record.slotId}|${dayKey(night.date)}`] = {
          ...record,
          position: positionOf({
            acquisitionState: record.acquisitionState,
            optionExpiry: record.optionExpiry,
            salesState: record.salesState,
            blockExpiry: record.blockExpiry,
            dueDate: record.dueDate,
            clientName: record.clientName,
            requestedBy: record.requestedBy.map((r) => r.name),
            buyPriceCents: record.buyPriceCents,
            buyCurrency: record.buyCurrency,
            sellPriceCents: record.sellPriceCents,
            sellCurrency: record.sellCurrency,
          }),
        };
      }

      // The night either side of the window, per room, so the sheet can tell a
      // stay that really begins on the first day shown from one that only
      // appears to because the window cuts it off (doc §5.4).
      const slotIds = [...new Set(nights.map((night) => night.slotId))];
      const edgeNights = slotIds.length
        ? await ctx.db.roomNight.findMany({
            where: {
              eventId: input.eventId,
              slotId: { in: slotIds },
              date: { in: [addDays(input.checkIn, -1), input.checkOut] },
            },
            include: nightInclude,
          })
        : [];
      const edges = { before: {} as Record<string, EdgeNight>, after: {} as Record<string, EdgeNight> };
      const edgeOf = (night: (typeof edgeNights)[number]): EdgeNight => {
        const record = flatten(night);
        const position = positionOf({
          acquisitionState: record.acquisitionState,
          optionExpiry: record.optionExpiry,
          salesState: record.salesState,
          blockExpiry: record.blockExpiry,
          dueDate: record.dueDate,
          clientName: record.clientName,
          requestedBy: record.requestedBy.map((r) => r.name),
          buyPriceCents: record.buyPriceCents,
          buyCurrency: record.buyCurrency,
          sellPriceCents: record.sellPriceCents,
          sellCurrency: record.sellCurrency,
        });
        return { sales: position.sales, acquisition: position.acquisition, clientName: record.clientName, requestedBy: record.requestedBy.map((r) => r.name) };
      };
      for (const night of edgeNights) (night.date < input.checkIn ? edges.before : edges.after)[night.slotId] = edgeOf(night);
      // A stay carrying on past the window: follow it night by night to where it really begins or
      // ends, so the sheet says "CI 17 Jun", not "before 24 Jun".
      const sameStay = (a: EdgeNight, b: EdgeNight) => blockKind(a) !== null && blockKind(a) === blockKind(b) && blockClient(a) === blockClient(b) && a.acquisition === b.acquisition;
      const outside = Object.keys(edges.before).length + Object.keys(edges.after).length
        ? await ctx.db.roomNight.findMany({
            where: {
              eventId: input.eventId,
              OR: [
                { slotId: { in: Object.keys(edges.before) }, date: { gte: addDays(input.checkIn, -366), lt: input.checkIn } },
                { slotId: { in: Object.keys(edges.after) }, date: { gte: input.checkOut, lt: addDays(input.checkOut, 366) } },
              ],
            },
            include: nightInclude,
          })
        : [];
      const bySlot = new Map<string, Map<string, EdgeNight>>();
      for (const night of outside) {
        const map = bySlot.get(night.slotId) ?? new Map<string, EdgeNight>();
        map.set(dayKey(night.date), edgeOf(night));
        bySlot.set(night.slotId, map);
      }
      for (const [slotId, edge] of Object.entries(edges.before)) {
        const nightsThere = bySlot.get(slotId);
        let day = addDays(input.checkIn, -1);
        let first: Date | null = null;
        for (let i = 0; i < 366; i++) {
          const there = nightsThere?.get(dayKey(day));
          if (!there || !sameStay(there, edge)) break;
          first = day;
          day = addDays(day, -1);
        }
        edge.stayFrom = first ? dayKey(first) : null;
      }
      for (const [slotId, edge] of Object.entries(edges.after)) {
        const nightsThere = bySlot.get(slotId);
        let day = new Date(input.checkOut);
        let until: Date | null = null;
        for (let i = 0; i < 366; i++) {
          const there = nightsThere?.get(dayKey(day));
          if (!there || !sameStay(there, edge)) break;
          day = addDays(day, 1);
          until = day;
        }
        edge.stayUntil = until ? dayKey(until) : null;
      }

      // The guests from the rooming lists (doc §6.9; the owner, 2026-11-26: "add the names onto
      // the inventory board — this is what we would look at to see the guest arrivals"): each
      // stay on a room shown, with who is in it, across the nights it covers.
      const shownSlots = [...properties.values()].flatMap((property) => [...property.categories.values()].flatMap((category) => [...category.slots.keys()]));
      const stays = shownSlots.length
        ? await ctx.db.roomingStay.findMany({
            where: { slotId: { in: shownSlots }, removedAt: null, checkIn: { lt: input.checkOut }, checkOut: { gt: input.checkIn } },
            select: { slotId: true, checkIn: true, checkOut: true, guests: true, guestLinkSentAt: true, checkedInAt: true, checkedOutAt: true, keyHandedOver: true, passports: true },
            orderBy: { checkIn: "asc" },
          })
        : [];
      // Where each room stands for its guests (the owner 2026-11-30: "when we hover over a name, can we
      // please see the room status"): its inspection and defects at the event (doc §6.10).
      const stayedSlots = [...new Set(stays.map((stay) => stay.slotId))];
      const [inspections, defects] = stayedSlots.length
        ? await Promise.all([
            ctx.db.inspection.findMany({ where: { eventId: input.eventId, slotId: { in: stayedSlots } }, orderBy: { createdAt: "desc" }, select: { slotId: true, status: true, kind: true, scheduledOn: true, finishedAt: true } }),
            ctx.db.defect.findMany({ where: { eventId: input.eventId, slotId: { in: stayedSlots } }, select: { slotId: true, severity: true, status: true } }),
          ])
        : [[], []];
      const roomStatus = (slotId: string) => {
        const latest = inspections.find((one) => one.slotId === slotId) ?? null;
        const own = defects.filter((one) => one.slotId === slotId);
        return {
          readiness: readinessOf(latest, own),
          inspection: latest && { status: latest.status, kind: latest.kind, on: latest.finishedAt ?? latest.scheduledOn },
          openDefects: own.filter((one) => one.status !== "CHECKED" && one.severity !== "DOCUMENT").length,
        };
      };
      const guests = stays
        .map((stay) => ({
          ...roomStatus(stay.slotId),
          linkSent: stay.guestLinkSentAt,
          checkedInAt: stay.checkedInAt,
          checkedOutAt: stay.checkedOutAt,
          keyHandedOver: stay.keyHandedOver,
          passports: Array.isArray(stay.passports) ? stay.passports.length : 0,
          guestCount: Array.isArray(stay.guests) ? stay.guests.length : 0,
          slotId: stay.slotId,
          checkIn: dayKey(stay.checkIn),
          checkOut: dayKey(stay.checkOut),
          names: (Array.isArray(stay.guests) ? (stay.guests as { firstName?: string; lastName?: string }[]) : [])
            .map((guest) => guestName({ firstName: guest.firstName ?? "", lastName: guest.lastName ?? "" }))
            // "TBC", "Empty": nobody named (the owner, 2026-12-09).
            .filter((name) => !isPlaceholderName(name)),
          // Each guest's flight, as they may fly in apart (2026-12-09).
          arrival: [...new Set(guestsOf(stay.guests).map((guest) => [guest.flight, guest.lands].filter(Boolean).join(" ")).filter(Boolean))].join(", ") || null,
        }))
        .filter((stay) => stay.names.length > 0);

      return {
        edges,
        guests,
        dates: eachNight(input.checkIn, input.checkOut),
        properties: [...properties.values()]
          .map((property) => ({
            ...property,
            categories: [...property.categories.values()]
              .map((category) => ({
                ...category,
                slots: [...category.slots.values()].sort(
                  (a, b) => a.slotNumber - b.slotNumber,
                ),
              }))
              // Same order the property form lists categories in — a hotel's
              // rooms first, whatever was added after (like a meeting room)
              // last — rather than alphabetical, where "Meeting Room" sorts
              // ahead of "ROH" by letter alone.
              // Parking spaces after every room type.
              .sort((a, b) => Number(a.kind !== "ROOM") - Number(b.kind !== "ROOM") || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        cells,
      };
    }),

  /**
   * Restores a ledger entry's affected nights to exactly how they were
   * before it ran — a real fix for "I did the wrong thing", not just the
   * narrow "untouched `materialise`" case `remove` covers. Refused, not
   * guessed around, the moment anything else has touched the same nights
   * since (doc §4.7).
   */
  undo: protectedProcedure
    .input(z.object({ ledgerEntryId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const entry = await ctx.db.ledgerEntry.findUnique({
        where: { id: input.ledgerEntryId },
      });
      if (!entry) {
        throw new TRPCError({ code: "NOT_FOUND", message: "No such change." });
      }
      if (!entry.undoable || !entry.beforeSnapshot) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "This change cannot be undone.",
        });
      }
      if (entry.undoneAt) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "This change has already been undone.",
        });
      }

      const snapshot = entry.beforeSnapshot as unknown as NightSnapshot[];
      const nightIds = snapshot.map((s) => s.nightId);

      // Only later changes still in force stand in the way: one that has
      // itself been undone, or the record of an undo, does not — so undoing
      // the latest change and then the one before it works (§4.7).
      const later = await ctx.db.ledgerEntry.findMany({
        where: {
          eventId: entry.eventId,
          createdAt: { gt: entry.createdAt },
          undoneAt: null,
          isUndo: false,
          nights: { some: { id: { in: nightIds } } },
        },
        include: {
          nights: { where: { id: { in: nightIds } }, include: nightInclude },
        },
        orderBy: { createdAt: "asc" },
      });
      if (later.length > 0) {
        const problems: Problem[] = later.flatMap((laterEntry) =>
          laterEntry.nights.map((night) => ({
            room: describeRoom(night),
            date: night.date,
            reason: `changed again since — "${laterEntry.summary}" — undo that first, or fix it by hand.`,
          })),
        );
        refuse(problems);
      }

      await ctx.db.$transaction(async (tx) => {
        const stillExisting: string[] = [];
        for (const s of snapshot) {
          if (!s.existed) {
            await tx.roomNight.deleteMany({ where: { id: s.nightId } });
            continue;
          }
          const current = await tx.roomNight.findUnique({
            where: { id: s.nightId },
            select: { id: true },
          });
          if (current) {
            await tx.roomNight.update({
              where: { id: s.nightId },
              data: snapshotToFields(s),
            });
          } else {
            // Already deleted by a since-severed `remove` — recreate it
            // with the same id rather than error, so undo still works.
            await tx.roomNight.create({
              data: {
                id: s.nightId,
                eventId: entry.eventId,
                slotId: s.slotId,
                date: new Date(s.date),
                ...snapshotToFields(s),
              },
            });
          }
          stillExisting.push(s.nightId);
        }

        await tx.ledgerEntry.update({
          where: { id: entry.id },
          data: { undoneAt: new Date() },
        });
        await tx.ledgerEntry.create({
          data: {
            eventId: entry.eventId,
            actorId: ctx.session.user.id,
            axis: entry.axis,
            undoable: false,
            isUndo: true,
            nightCount: snapshot.length,
            summary: `Undid: ${entry.summary}`,
            nights: { connect: stillExisting.map((id) => ({ id })) },
          },
        });
      });

      return { undone: snapshot.length };
    }),
});

/**
 * What each action writes. Attribute-only actions touch nothing but their own
 * fields, so a re-price never quietly moves a state.
 */
/** Left out keeps what the night has; empty or null clears it on purpose (doc §4.8). */
function keepText(value: string | null | undefined) {
  if (value === undefined) return undefined;
  return value?.trim() || null;
}

/** A price and its currency travel together (invariant §4.5.9): given, cleared, or left as they are. */
function keepPrice<C extends string, K extends string>(
  cents: number | null | undefined,
  currency: string | undefined,
  centsKey: C,
  currencyKey: K,
): Partial<Record<C, number | null> & Record<K, string | null>> {
  if (cents === undefined) return {};
  return { [centsKey]: cents, [currencyKey]: cents === null ? null : (currency ?? null) } as Partial<
    Record<C, number | null> & Record<K, string | null>
  >;
}

/**
 * One line per field and value that a change altered — "Sell price: US$ 450.00
 * → US$ 480.00 (21 room-nights)" — for the ledger (doc §4.7). The status itself
 * is already in the entry's from/to; these are the details beside it.
 */
function describeChanges(before: LoadedNight[], after: LoadedNight[]) {
  const person = (user: { name: string | null; email: string | null } | null) => user?.name ?? user?.email ?? null;
  const money = (cents: number | null, currency: string | null) =>
    cents === null ? null : currency ? formatMoney(cents, currency) : String(cents / 100);
  const note = (text: string | null) => (text ? `“${text.length > 60 ? `${text.slice(0, 57)}…` : text}”` : null);
  const date = (value: Date | null) => (value ? formatDay(value) : null);
  const fields: { label: string; read: (night: LoadedNight) => string | null }[] = [
    { label: "Supplier reference", read: (night) => night.supplierRef },
    { label: "Option deadline", read: (night) => date(night.optionExpiry) },
    { label: "Buy price", read: (night) => money(night.buyPriceCents, night.buyCurrency) },
    { label: "Supplier notes", read: (night) => note(night.acquisitionNotes) },
    { label: "Supplier-side rep", read: (night) => person(night.acquisitionOwner) },
    { label: "Supplier contract", read: (night) => night.acquisitionContract?.name ?? null },
    { label: "Client", read: (night) => night.client?.name ?? null },
    { label: "Client reference", read: (night) => night.clientRef },
    { label: "Deadline", read: (night) => date(night.blockExpiry) },
    { label: "Payment due", read: (night) => date(night.dueDate) },
    { label: "Sell price", read: (night) => money(night.sellPriceCents, night.sellCurrency) },
    { label: "Client notes", read: (night) => note(night.salesNotes) },
    { label: "Client-side rep", read: (night) => person(night.salesOwner) },
    { label: "Client contract", read: (night) => night.salesContract?.name ?? null },
  ];
  const was = new Map(before.map((night) => [night.id, night]));
  const counts = new Map<string, { order: number; line: string; count: number }>();
  for (const night of after) {
    const old = was.get(night.id);
    if (!old) continue;
    fields.forEach((field, order) => {
      const from = field.read(old);
      const to = field.read(night);
      if (from === to) return;
      const line = `${field.label}: ${from ?? "—"} → ${to ?? "—"}`;
      const entry = counts.get(line) ?? { order, line, count: 0 };
      entry.count += 1;
      counts.set(line, entry);
    });
  }
  if (counts.size === 0) return null;
  const lines = [...counts.values()]
    .sort((a, b) => a.order - b.order || b.count - a.count)
    .map((entry) => `${entry.line} (${entry.count} room-night${entry.count === 1 ? "" : "s"})`);
  const shown = lines.slice(0, 15);
  return [...shown, ...(lines.length > shown.length ? [`…and ${lines.length - shown.length} more changes`] : [])].join("\n");
}

function buildUpdate(
  action: InventoryAction,
  input: z.infer<typeof attributes>,
) {
  const acquisitionTo = acquisitionTarget[action];
  const salesTo = salesTarget[action];

  switch (action) {
    case "START_NEGOTIATION":
    case "TAKE_OPTION":
    case "BUY":
      return {
        acquisitionState: acquisitionTo,
        // Only an option carries an expiry; buying clears the clock.
        optionExpiry: acquisitionTo === "OPTION" ? input.optionExpiry : null,
        // The rest keeps what each night has unless given (doc §4.8).
        supplierRef: keepText(input.supplierRef),
        ...keepPrice(input.buyPriceCents, input.buyCurrency, "buyPriceCents", "buyCurrency"),
        acquisitionOwnerId: input.acquisitionOwnerId,
        acquisitionNotes: keepText(input.acquisitionNotes),
        acquisitionContractId: input.acquisitionContractId,
      };

    case "UPDATE_SUPPLIER_DETAILS":
      return {
        supplierRef: keepText(input.supplierRef),
        ...keepPrice(input.buyPriceCents, input.buyCurrency, "buyPriceCents", "buyCurrency"),
        acquisitionOwnerId: input.acquisitionOwnerId,
        acquisitionNotes: keepText(input.acquisitionNotes),
        acquisitionContractId: input.acquisitionContractId,
      };

    case "UPDATE_CLIENT_DETAILS":
      return {
        clientRef: keepText(input.clientRef),
        dueDate: input.dueDate,
        ...keepPrice(input.sellPriceCents, input.sellCurrency, "sellPriceCents", "sellCurrency"),
        salesOwnerId: input.salesOwnerId,
        salesNotes: keepText(input.salesNotes),
        salesContractId: input.salesContractId,
      };

    case "ABANDON":
      // Back to nothing started: the supplier relationship is gone, so the
      // details of it go with it. The ledger keeps what it was.
      return {
        acquisitionState: "NONE" as const,
        acquisitionContractId: null,
        supplierRef: null,
        optionExpiry: null,
        buyPriceCents: null,
        buyCurrency: null,
        acquisitionNotes: input.acquisitionNotes?.trim() || null,
      };

    case "RELEASE":
      // Handed back, but the price and the reference stay — releasing must
      // never erase history (doc §11.3).
      return {
        acquisitionState: "RELEASED" as const,
        optionExpiry: null,
        acquisitionNotes: input.acquisitionNotes?.trim() || null,
      };

    case "BLOCK":
    case "SELL":
      return {
        salesState: salesTo,
        clientId: input.clientId,
        // Only a block carries an expiry; signing clears the clock.
        blockExpiry: salesTo === "BLOCKED" ? input.blockExpiry : null,
        // The rest keeps what each night has unless given (doc §4.8); a night
        // passing to another client is cleared of the last one's after this.
        clientRef: keepText(input.clientRef),
        // A sale has no decision left to chase (doc §4.2).
        dueDate: salesTo === "SOLD" ? null : input.dueDate,
        ...keepPrice(input.sellPriceCents, input.sellCurrency, "sellPriceCents", "sellCurrency"),
        salesOwnerId: input.salesOwnerId,
        salesNotes: keepText(input.salesNotes),
        ...(input.salesRequestId !== undefined && { salesRequestId: input.salesRequestId }),
        salesContractId: input.salesContractId,
      };

    case "RELEASE_HOLD":
      // The hold is gone, so it belongs to no request any more.
      return {
        salesState: "NONE" as const,
        clientId: null,
        salesRequestId: null,
        salesContractId: null,
        clientRef: null,
        blockExpiry: null,
        dueDate: null,
        sellPriceCents: null,
        sellCurrency: null,
        salesNotes: input.salesNotes?.trim() || null,
      };

    case "CANCEL_SALE":
      // The client stays on the record: a cancelled sale is history we keep,
      // and it stops counting as sold (doc §4.2, §11.3).
      return {
        salesState: "CANCELLED" as const,
        blockExpiry: null,
        salesNotes: input.salesNotes?.trim() || null,
      };

    case "EXTEND_OPTION":
      return { optionExpiry: input.optionExpiry };
    case "EXTEND_BLOCK":
      return { blockExpiry: input.blockExpiry };
    case "REPRICE_BUY":
      return {
        buyPriceCents: input.buyPriceCents,
        buyCurrency: input.buyCurrency,
      };
    case "REPRICE_SELL":
      return {
        sellPriceCents: input.sellPriceCents,
        sellCurrency: input.sellCurrency,
      };
    case "REASSIGN_ACQUISITION_OWNER":
      return { acquisitionOwnerId: input.acquisitionOwnerId };
    case "REASSIGN_SALES_OWNER":
      return { salesOwnerId: input.salesOwnerId };

    default:
      // REQUEST and WITHDRAW_REQUEST do not touch the room-night row.
      return {};
  }
}
