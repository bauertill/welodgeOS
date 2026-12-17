import { BudgetBasis, LostReason, SalesRequestStage, WaitingOn, type Prisma, type PrismaClient } from "generated/prisma";
import { TRPCError } from "@trpc/server";
import { randomBytes } from "crypto";
import { z } from "zod";

import { addDays, dayKey, nightsBetween, parseDay, today } from "~/lib/dates";
import { formatDate, formatMoney, formatRange } from "~/lib/format";
import {
  clientContractingKeys,
  contractingFields,
  currencyForCountry,
  interestFields,
  isClosed,
  openStages,
  lostReasonLabels,
  salesStageLabels,
  waitingOnLabels,
  splitContractContacts,
} from "~/lib/sales";
import { clientCompanyFields, clientCompanyKeys, type ClientCompanyKey } from "~/lib/clients";
import { locationName, peopleWords, wishesInWords } from "~/lib/needs";
import { measuredPlaces } from "~/lib/scouting";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "~/server/api/trpc";
import { applyByPeriod, applyInventoryChange, checkPeriods } from "~/server/api/routers/inventory";
import { diffFields, logAudit } from "~/server/audit";
import { deliverImmediate, notify, requestManagers } from "~/server/notify";
import { geocode, placeDetails, searchPlaces } from "~/server/places";
import { createFoundProperty, foundPlaceInput } from "~/server/found-property";
import { ensureGetRateTask, GET_RATE } from "~/server/get-rate";
import { HOTEL_CONTACT } from "~/server/hotel-contact";
import { ensureSourcingTask } from "~/server/sourcing";
import { fit } from "~/lib/sourcing-fit";
import { ensureBlockTasks } from "~/server/block-task";
import { findNearby, knownAlready, type Source } from "~/server/discover";
import { eventRates } from "~/server/event-rates";
import { snapshotNight } from "~/server/inventory";
import { visibleTo } from "~/server/private-tasks";

/**
 * Sales requests (doc §4.11): a client's interest in accommodation, followed
 * from the first enquiry until it is signed, released, lost, or never
 * answered — with who to chase and when, and the contracting details the
 * lawyers need.
 */

const text = z.string().max(20000).optional();
/** "2028-07-10", or "" to clear it. */
const day = z
  .string()
  .regex(/^(\d{4}-\d{2}-\d{2})?$/, "That date does not look right")
  .optional();

const textKeys = [...interestFields, ...contractingFields].map((field) => field.key);
const textShape = Object.fromEntries(textKeys.map((key) => [key, text])) as Record<
  (typeof textKeys)[number],
  typeof text
>;

const requestInput = z.object({
  ...textShape,
  contactId: z.string().nullable().optional(),
  eventId: z.string().nullable().optional(),
  ownerId: z.string().nullable().optional(),
  followUpOn: day,
  nextStep: text,
  proposalSentOn: day,
  blockedUntil: day,
  valueCents: z.number().int().min(0).nullable().optional(),
  valueCurrency: z.string().length(3).nullable().optional(),
  /** The client's contract this request is an addendum to, or null for a request of its own (doc §4.11). */
  amendsContractId: z.string().nullable().optional(),
});

const blank = (value: string) => (value.trim() ? value.trim() : null);
const toDate = (value: string) => (value ? parseDay(value) : null);

/** Only what was sent is changed; left out means unchanged. */
function dataFrom(input: z.infer<typeof requestInput>) {
  const data: Prisma.SalesRequestUncheckedUpdateInput = {};
  for (const key of [...textKeys, "nextStep"] as const) {
    const value = input[key];
    if (value !== undefined) data[key] = blank(value);
  }
  for (const key of ["contactId", "eventId", "ownerId", "amendsContractId"] as const) {
    if (input[key] !== undefined) data[key] = input[key] || null;
  }
  for (const key of ["followUpOn", "proposalSentOn", "blockedUntil"] as const) {
    const value = input[key];
    if (value !== undefined) data[key] = toDate(value);
  }
  if (input.valueCents !== undefined) {
    data.valueCents = input.valueCents;
    // A currency with no amount behind it is noise (§4.5).
    data.valueCurrency = input.valueCents === null ? null : (input.valueCurrency ?? "EUR");
  }
  return data;
}

const person = { select: { id: true, name: true, email: true, image: true } } as const;
const include = {
  client: { select: { id: true, name: true, shortName: true } },
  contact: { select: { id: true, name: true, title: true, email: true } },
  event: { select: { id: true, name: true, country: true, startDate: true, endDate: true } },
  owner: { select: { id: true, name: true, email: true, image: true, bookingLink: true } },
  coOwners: { select: { id: true, name: true, email: true, image: true }, orderBy: { name: "asc" } },
  closeTo: { select: { id: true, name: true }, orderBy: { name: "asc" } },
  lines: { orderBy: [{ position: "asc" }] },
  closeToPoints: { orderBy: [{ position: "asc" }] },
  locations: {
    orderBy: [{ position: "asc" }],
    include: {
      closeTo: { select: { id: true, name: true }, orderBy: { name: "asc" } },
      points: { orderBy: [{ position: "asc" }] },
      lines: { orderBy: [{ position: "asc" }] },
    },
  },
  amendsContract: { select: { id: true, name: true, signedOn: true, eventId: true } },
} satisfies Prisma.SalesRequestInclude;

async function needsLinkInUse(db: Prisma.TransactionClient, token: string) {
  const found = await db.salesRequest.count({ where: { needsToken: token } });
  if (!found) throw new TRPCError({ code: "NOT_FOUND", message: "This link is not in use any more." });
}

export const budgetBasisLabels: Record<BudgetBasis, string> = {
  PER_ROOM_NIGHT: "per room per night",
  PER_PERSON_NIGHT: "per person per night",
  TOTAL: "in total",
};

/** The request in detail (doc §4.11), as given after a call or by the client through their link. */
const lineInput = z.object({
  rooms: z.number().int().min(1, "Say how many units on each line, like 20").max(10_000),
  roomType: z.string().max(200),
  /** How many share each unit. */
  people: z.number().int().min(1).max(50).nullable().default(null),
  checkIn: day,
  checkOut: day,
});

/**
 * One place the client needs rooms (doc §4.11): what to be close to, the units
 * and periods there, and notes for it alone. `id` keeps a saved location —
 * and its sourcing task — the same across edits.
 */
const locationInput = z.object({
  id: z.string().max(100).optional(),
  name: z.string().max(200).default(""),
  notes: z.string().max(5000).default(""),
  lines: z.array(lineInput).max(50),
  closeToIds: z.array(z.string()).max(50),
  /** Their own places, found by address or picked on a map. */
  points: z
    .array(
      z.object({
        label: z.string().trim().min(1, "Give each place a name, like Our office").max(200),
        address: z.string().max(500),
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
      }),
    )
    .max(20),
});

const detailsInput = z.object({
  locations: z.array(locationInput).min(1).max(20),
  budgetCents: z.number().int().min(0).nullable(),
  budgetCurrency: z.string().length(3).nullable(),
  budgetBasis: z.nativeEnum(BudgetBasis).nullable(),
  closeToOther: z.string().max(2000),
  /** Room types and occupancy, in words. */
  clientComments: z.string().max(10_000),
  // What they want with the rooms (doc §4.11) — left out, nothing said.
  breakfast: z.boolean().nullable().default(null),
  parking: z.boolean().nullable().default(null),
  parkingSpaces: z.number().int().min(1).max(10_000).nullable().default(null),
});

/**
 * Save a request's details; the first time makes the enquiry a sales request.
 * Places to be close to must be the request's own event's.
 */
async function saveDetails(
  tx: Prisma.TransactionClient,
  id: string,
  details: z.infer<typeof detailsInput>,
  actor: { id: string | null; summary: string },
) {
  const before = await tx.salesRequest.findUniqueOrThrow({ where: { id }, include });
  const several = details.locations.length > 1;
  for (const [l, location] of details.locations.entries()) {
    for (const [index, line] of location.lines.entries()) {
      if (line.checkIn && line.checkOut && line.checkOut <= line.checkIn) {
        const where = several ? `${location.name.trim() || `Location ${l + 1}`}, line ${index + 1}` : `Line ${index + 1}`;
        throw new TRPCError({ code: "BAD_REQUEST", message: `${where}: the departure must be after the arrival.` });
      }
    }
  }
  const allIds = [...new Set(details.locations.flatMap((location) => location.closeToIds))];
  const places = allIds.length
    ? await tx.placeOfInterest.findMany({ where: { id: { in: allIds }, eventId: before.eventId ?? "" }, select: { id: true } })
    : [];
  const known = new Set(places.map((place) => place.id));

  // The locations: kept by id (so each keeps its sourcing task), new ones made, the rest removed.
  const existing = new Set(before.locations.map((location) => location.id));
  const kept: string[] = [];
  await tx.salesRequestLine.deleteMany({ where: { salesRequestId: id } });
  await tx.salesRequestPoint.deleteMany({ where: { salesRequestId: id } });
  for (const [position, location] of details.locations.entries()) {
    const data = {
      name: blank(location.name),
      notes: blank(location.notes),
      position,
      closeTo: { set: location.closeToIds.filter((placeId) => known.has(placeId)).map((placeId) => ({ id: placeId })) },
    };
    const saved =
      location.id && existing.has(location.id)
        ? await tx.salesRequestLocation.update({ where: { id: location.id }, data, select: { id: true } })
        : await tx.salesRequestLocation.create({ data: { ...data, closeTo: { connect: data.closeTo.set }, salesRequestId: id }, select: { id: true } });
    kept.push(saved.id);
    await tx.salesRequestLine.createMany({
      data: location.lines.map((line, index) => ({
        salesRequestId: id,
        locationId: saved.id,
        rooms: line.rooms,
        roomType: blank(line.roomType),
        people: line.people,
        checkIn: line.checkIn ? parseDay(line.checkIn) : null,
        checkOut: line.checkOut ? parseDay(line.checkOut) : null,
        // Numbered across the request, location by location.
        position: position * 100 + index,
      })),
    });
    await tx.salesRequestPoint.createMany({
      data: location.points.map((point, index) => ({
        ...point,
        address: blank(point.address),
        salesRequestId: id,
        locationId: saved.id,
        position: position * 100 + index,
      })),
    });
  }
  await tx.salesRequestLocation.deleteMany({ where: { salesRequestId: id, id: { notIn: kept } } });

  const after = await tx.salesRequest.update({
    where: { id },
    data: {
      budgetCents: details.budgetCents,
      budgetCurrency: details.budgetCents === null ? null : (details.budgetCurrency ?? "EUR"),
      budgetBasis: details.budgetCents === null ? null : (details.budgetBasis ?? "PER_ROOM_NIGHT"),
      // The request's places are all its locations' together.
      closeTo: { set: places },
      closeToOther: blank(details.closeToOther),
      clientComments: blank(details.clientComments),
      breakfast: details.breakfast,
      parking: details.parking,
      parkingSpaces: details.parking ? details.parkingSpaces : null,
      detailedAt: before.detailedAt ?? new Date(),
    },
    include,
  });
  await logAudit(tx, {
    actorId: actor.id,
    entity: "SalesRequest",
    entityId: id,
    summary: before.detailedAt ? actor.summary : `${actor.summary} — now a sales request`,
    changes: diffFields(readable(before), readable(after), historyFields),
  });
  // Now a sales request: its sourcing task goes on the board, and it moves to Specify (doc §4.11).
  await ensureSourcingTask(tx, id, actor.id);
  if (after.stage === "INITIAL_INTEREST") await moveStage(tx, actor.id, id, "SPECIFY");
  return { before, after };
}

type Loaded = Prisma.SalesRequestGetPayload<{ include: typeof include }>;

/** How a request reads in its history — words and dates, not stored codes. */
function readable(request: Loaded) {
  const date = (value: Date | null) => (value ? formatDate(value) : null);
  return {
    ...request,
    stage: salesStageLabels[request.stage],
    contact: request.contact?.name ?? null,
    event: request.event?.name ?? null,
    owner: request.owner?.name ?? request.owner?.email ?? null,
    followUpOn: date(request.followUpOn),
    proposalSentOn: date(request.proposalSentOn),
    blockedUntil: date(request.blockedUntil),
    closedOn: date(request.closedOn),
    amendsContract: request.amendsContract?.name ?? null,
    asked:
      request.locations
        .flatMap((location, index) => {
          const lines = location.lines.map((line) =>
            [
              `${line.rooms} × ${line.roomType ?? "units"}`,
              peopleWords(line.people),
              line.checkIn && line.checkOut ? formatRange(line.checkIn, line.checkOut) : null,
            ]
              .filter(Boolean)
              .join(", "),
          );
          if (request.locations.length < 2 && !location.name) return lines;
          const head = locationName(location, index);
          return [`${head}:`, ...lines.map((line) => `  ${line}`), ...(location.notes ? [`  ${location.notes}`] : [])];
        })
        .join("\n") || null,
    budgetAmount:
      request.budgetCents !== null && request.budgetCurrency
        ? `${formatMoney(request.budgetCents, request.budgetCurrency)}${request.budgetBasis ? ` ${budgetBasisLabels[request.budgetBasis]}` : ""}`
        : null,
    closeToNames:
      [...request.closeTo.map((place) => place.name), ...request.closeToPoints.map((point) => point.label), request.closeToOther].filter(Boolean).join(", ") ||
      null,
    wishes: wishesInWords(request).join("\n") || null,
    value:
      request.valueCents !== null && request.valueCurrency
        ? formatMoney(request.valueCents, request.valueCurrency)
        : null,
  };
}

const historyFields = [
  { key: "stage", label: "Stage" },
  { key: "owner", label: "Account manager" },
  { key: "contact", label: "Contact" },
  { key: "event", label: "Event" },
  { key: "amendsContract", label: "Addendum to" },
  { key: "followUpOn", label: "Follow up on" },
  { key: "nextStep", label: "Next step" },
  { key: "proposalSentOn", label: "Proposal sent on" },
  { key: "blockedUntil", label: "Deadline" },
  { key: "value", label: "Value" },
  { key: "asked", label: "Rooms and periods" },
  { key: "budgetAmount", label: "Budget" },
  { key: "closeToNames", label: "Close to" },
  { key: "clientComments", label: "Client's comments" },
  { key: "wishes", label: "Preferences" },
  ...interestFields.map(({ key, label }) => ({ key, label })),
  ...contractingFields.map(({ key, label }) => ({ key, label })),
] as { key: keyof ReturnType<typeof readable>; label: string }[];

async function checkContact(db: Prisma.TransactionClient, contactId: string | null | undefined, clientId: string) {
  if (!contactId) return;
  const contact = await db.clientContact.findUnique({ where: { id: contactId }, select: { clientId: true } });
  if (contact?.clientId !== clientId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "That contact does not work at this client." });
  }
}

/**
 * An addendum is to one of the client's own contracts with us, for the
 * request's event (doc §4.11) — anything else is refused. Returns the
 * contract's event, which the request takes when it has none yet.
 */
async function checkAddendum(db: Prisma.TransactionClient, contractId: string | null | undefined, clientId: string, eventId: string | null | undefined) {
  if (!contractId) return null;
  const contract = await db.contract.findUnique({ where: { id: contractId }, select: { party: true, clientId: true, eventId: true } });
  if (!contract || contract.party !== "CLIENT" || contract.clientId !== clientId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "An addendum is to one of this client's own contracts." });
  }
  if (eventId && eventId !== contract.eventId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "An addendum is for the same event as the contract it adds to." });
  }
  return contract.eventId;
}

/** "2028-07-10", required. */
const dayRequired = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Give the date");

const roomVerbs = { REQUEST: "Rooms requested", BLOCK: "Rooms blocked", SELL: "Rooms sold" } as const;
const changeVerbs = {
  BLOCK: "Requested rooms blocked",
  SELL: "Rooms sold",
  WITHDRAW_REQUEST: "Request for rooms withdrawn",
  EXTEND_BLOCK: "Block extended",
  RELEASE_HOLD: "Block released",
  CANCEL_SALE: "Sale cancelled",
} as const;

/**
 * Every room of a category over a stay, and whether it could go to this
 * client: held by no other client on any of those nights. A room this client
 * already holds on any of them is theirs, not free. Every room of the
 * category counts, whether or not anything has happened on it yet (doc §3.6).
 */
async function roomsFor(
  db: Prisma.TransactionClient,
  input: { eventId: string; categoryId: string; clientId: string; checkIn: Date; checkOut: Date },
) {
  const nightCount = nightsBetween(input.checkIn, input.checkOut);
  const category = await db.roomCategory.findUniqueOrThrow({ where: { id: input.categoryId }, select: { unitCount: true } });
  await db.roomSlot.createMany({
    data: Array.from({ length: category.unitCount }, (_, i) => ({ categoryId: input.categoryId, slotNumber: i + 1 })),
    skipDuplicates: true,
  });
  const slots = await db.roomSlot.findMany({
    where: { categoryId: input.categoryId },
    orderBy: { slotNumber: "asc" },
    select: {
      id: true,
      slotNumber: true,
      roomNights: {
        where: { eventId: input.eventId, date: { gte: input.checkIn, lt: input.checkOut } },
        select: { salesState: true, clientId: true, acquisitionState: true, requests: { where: { clientId: input.clientId }, select: { id: true } } },
      },
    },
  });
  const hard = (state: string) => state === "BLOCKED" || state === "SOLD";
  // The client's nights either side of the stay: a room they hold the night
  // before check-in, or on check-out night, is the same room carrying on.
  const either = await db.roomNight.findMany({
    where: {
      eventId: input.eventId,
      slotId: { in: slots.map((slot) => slot.id) },
      date: { in: [addDays(input.checkIn, -1), input.checkOut] },
      clientId: input.clientId,
      salesState: { in: ["BLOCKED", "SOLD"] },
    },
    select: { slotId: true },
  });
  const sides = new Map<string, number>();
  for (const night of either) sides.set(night.slotId, (sides.get(night.slotId) ?? 0) + 1);
  // A room beyond a lowered count only while it still has nights here.
  return slots.filter((slot) => slot.slotNumber <= category.unitCount || slot.roomNights.length > 0).map((slot) => {
    const present = slot.roomNights.length === nightCount;
    const heldByOther = slot.roomNights.some((night) => hard(night.salesState) && night.clientId !== input.clientId);
    // The client's own: held by them, or already requested for them — so the lines of one offer
    // land on different rooms, not all on the same few (2026-12-07: Paramount's 16 rooms were
    // requested line by line onto rooms #1–#6, and blocking them blocked only those six).
    const theirs = slot.roomNights.some((night) => (hard(night.salesState) && night.clientId === input.clientId) || night.requests.length > 0);
    return {
      slotId: slot.id,
      slotNumber: slot.slotNumber,
      present,
      theirs,
      free: !heldByOther && !theirs,
      bought: present && slot.roomNights.every((night) => night.acquisitionState === "BOUGHT"),
      carriesOn: sides.get(slot.id) ?? 0,
    };
  });
}

/**
 * Nights as the rectangles the inventory changes in — rooms × a run of dates
 * (doc §4.8). A request's rooms are usually one rectangle; where rooms arrive
 * or leave on different days, each run is its own.
 */
export function rectangles(nights: { slotId: string; date: Date }[]) {
  const bySlot = new Map<string, Date[]>();
  for (const night of nights) bySlot.set(night.slotId, [...(bySlot.get(night.slotId) ?? []), night.date]);
  const runs = new Map<string, { slotIds: string[]; checkIn: Date; checkOut: Date }>();
  for (const [slotId, dates] of bySlot) {
    dates.sort((a, b) => a.getTime() - b.getTime());
    let start = dates[0]!;
    let end = dates[0]!;
    const flush = () => {
      const checkOut = addDays(end, 1);
      const key = `${start.toISOString()}|${checkOut.toISOString()}`;
      const run = runs.get(key) ?? { slotIds: [], checkIn: start, checkOut };
      run.slotIds.push(slotId);
      runs.set(key, run);
    };
    for (const date of dates.slice(1)) {
      if (nightsBetween(end, date) === 1) end = date;
      else {
        flush();
        start = date;
        end = date;
      }
    }
    flush();
  }
  return [...runs.values()];
}

const addRoomsInput = z.object({
  id: z.string(),
  categoryId: z.string(),
  rooms: z.number().int().min(1).max(500),
  checkIn: dayRequired,
  checkOut: dayRequired,
  action: z.enum(["REQUEST", "BLOCK", "SELL"]),
  blockExpiry: day,
  sellPriceCents: z.number().int().min(0).nullable().optional(),
  sellCurrency: z.string().length(3).optional(),
  clientRef: z.string().max(200).optional(),
  /** The client contract a sale is made under (doc §7.1). */
  salesContractId: z.string().optional(),
  /** Different rates for different dates — pre, event, post (doc §4.8). */
  periods: z
    .array(z.object({ checkIn: dayRequired, checkOut: dayRequired, priceCents: z.number().int().min(0), currency: z.string().length(3) }))
    .max(20)
    .optional(),
});

/** Request, block or sell rooms for a request — addRooms, and an offer's block (doc §4.11). */
export async function addRoomsTx(tx: Prisma.TransactionClient, actorId: string, input: z.infer<typeof addRoomsInput>) {
  const request = await tx.salesRequest.findUniqueOrThrow({
    where: { id: input.id },
    select: { clientId: true, eventId: true, ownerId: true },
  });
  if (!request.eventId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Choose the event under Details first — rooms belong to an event." });
  }
  const checkIn = parseDay(input.checkIn);
  const checkOut = parseDay(input.checkOut);
  if (checkOut <= checkIn) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Check-out must be after check-in; check-out day is never a night." });
  }
  const rooms = await roomsFor(tx, { eventId: request.eventId, categoryId: input.categoryId, clientId: request.clientId, checkIn, checkOut });
  const free = rooms
    .filter((room) => room.free)
    // The client's own stay carrying on first (the owner 2026-11-30: FDFA's third period landed one
    // room over and looked like 11 rooms), then rooms bought, then the lowest room numbers.
    .sort((a, b) => b.carriesOn - a.carriesOn || Number(b.bought) - Number(a.bought) || a.slotNumber - b.slotNumber);
  if (free.length < input.rooms) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Nothing was changed. Only ${free.length} of these rooms ${free.length === 1 ? "is" : "are"} free for every night of the stay. Ask for fewer, or split the dates.`,
    });
  }
  const chosen = free.slice(0, input.rooms);
  const periods = input.periods?.map((period) => ({ ...period, checkIn: parseDay(period.checkIn), checkOut: parseDay(period.checkOut) }));
  if (periods?.length) checkPeriods(periods, checkIn, checkOut);
  const apply = (change: Parameters<typeof applyInventoryChange>[2]) =>
    periods?.length ? applyByPeriod(tx, actorId, change, periods) : applyInventoryChange(tx, actorId, change);
  const outcome = await apply({
    eventId: request.eventId,
    slotIds: chosen.map((room) => room.slotId),
    checkIn,
    checkOut,
    action: input.action,
    clientId: request.clientId,
    salesRequestId: input.id,
    blockExpiry: input.blockExpiry ? parseDay(input.blockExpiry) : undefined,
    sellPriceCents: input.sellPriceCents ?? undefined,
    sellCurrency: input.sellPriceCents != null ? input.sellCurrency : undefined,
    clientRef: input.clientRef,
    salesOwnerId: request.ownerId ?? undefined,
    ...(input.action === "SELL" && input.salesContractId && { salesContractId: input.salesContractId }),
  });
  // Rooms blocked here have to be held at the hotel too (doc §4.8, the blocking task), as from the stock sheet.
  if (input.action === "BLOCK") {
    await ensureBlockTasks(tx, {
      actorId,
      eventId: request.eventId,
      clientId: request.clientId,
      salesRequestId: input.id,
      slotIds: chosen.map((room) => room.slotId),
      checkIn,
      checkOut,
      blockExpiry: input.blockExpiry ? parseDay(input.blockExpiry) : undefined,
    });
  }
  const category = await tx.roomCategory.findUniqueOrThrow({
    where: { id: input.categoryId },
    select: { name: true, property: { select: { name: true } } },
  });
  await logAudit(tx, {
    actorId: actorId,
    entity: "SalesRequest",
    entityId: input.id,
    summary: `${roomVerbs[input.action]}: ${input.rooms} × ${category.name}, ${category.property.name}, ${formatRange(checkIn, checkOut)}`,
    changes: `Rooms #${chosen.map((room) => room.slotNumber).sort((a, b) => a - b).join(", #")} · ${outcome.nights} room-nights`,
  });
  return { ...outcome, slotNumbers: chosen.map((room) => room.slotNumber).sort((a, b) => a - b) };
}

const changeRoomsInput = z.object({
  id: z.string(),
  categoryId: z.string(),
  state: z.enum(["REQUESTED", "BLOCKED", "SOLD"]),
  action: z.enum(["BLOCK", "SELL", "WITHDRAW_REQUEST", "EXTEND_BLOCK", "RELEASE_HOLD", "CANCEL_SALE"]),
  blockExpiry: day,
  sellPriceCents: z.number().int().min(0).nullable().optional(),
  sellCurrency: z.string().length(3).optional(),
  salesContractId: z.string().optional(),
});

/** Move a request's rooms of one category on — changeRooms, and an offer closing or withdrawn (doc §4.11). */
export async function changeRoomsTx(tx: Prisma.TransactionClient, actorId: string, input: z.infer<typeof changeRoomsInput>) {
  const allowed = {
    REQUESTED: ["BLOCK", "SELL", "WITHDRAW_REQUEST"],
    BLOCKED: ["SELL", "EXTEND_BLOCK", "RELEASE_HOLD"],
    SOLD: ["CANCEL_SALE"],
  } as const;
  if (!(allowed[input.state] as readonly string[]).includes(input.action)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "That cannot be done to these rooms." });
  }
  const request = await tx.salesRequest.findUniqueOrThrow({
    where: { id: input.id },
    select: { clientId: true, eventId: true, ownerId: true },
  });
  if (!request.eventId) throw new TRPCError({ code: "BAD_REQUEST", message: "This request has no event." });
  const eventId = request.eventId;

  // The nights in question, with what a sale would otherwise wipe.
  const nights =
    input.state === "REQUESTED"
      ? (
          await tx.roomNightRequest.findMany({
            where: { salesRequestId: input.id, roomNight: { slot: { categoryId: input.categoryId } } },
            select: {
              clientRef: true,
              sellPriceCents: true,
              sellCurrency: true,
              notes: true,
              roomNight: { select: { slotId: true, date: true } },
            },
          })
        ).map((claim) => ({
          slotId: claim.roomNight.slotId,
          date: claim.roomNight.date,
          clientRef: claim.clientRef,
          sellPriceCents: claim.sellPriceCents,
          sellCurrency: claim.sellCurrency,
          salesNotes: claim.notes,
          dueDate: null as Date | null,
          salesOwnerId: request.ownerId,
        }))
      : await tx.roomNight.findMany({
          where: { salesRequestId: input.id, salesState: input.state, slot: { categoryId: input.categoryId } },
          select: {
            slotId: true,
            date: true,
            clientRef: true,
            sellPriceCents: true,
            sellCurrency: true,
            salesNotes: true,
            dueDate: true,
            salesOwnerId: true,
          },
        });
  if (nights.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "There are no such rooms on this request any more." });

  let applied = 0;
  for (const rect of rectangles(nights)) {
    const these = nights.filter((night) => rect.slotIds.includes(night.slotId) && night.date >= rect.checkIn && night.date < rect.checkOut);
    const same = <K extends keyof (typeof these)[number]>(key: K) => {
      const values = new Set(these.map((night) => String(night[key] instanceof Date ? (night[key] as Date).toISOString() : night[key])));
      return values.size === 1 ? these[0]![key] : undefined;
    };
    const priceGiven = input.sellPriceCents !== undefined;
    const outcome = await applyInventoryChange(tx, actorId, {
      eventId,
      slotIds: rect.slotIds,
      checkIn: rect.checkIn,
      checkOut: rect.checkOut,
      action: input.action,
      clientId: request.clientId,
      ...((input.action === "BLOCK" || input.action === "SELL") && { salesRequestId: input.id }),
      ...(input.action === "SELL" && input.salesContractId && { salesContractId: input.salesContractId }),
      blockExpiry: input.blockExpiry ? parseDay(input.blockExpiry) : undefined,
      // A sale keeps what the block said unless told otherwise; a mix
      // across nights is not guessed at.
      sellPriceCents: priceGiven ? (input.sellPriceCents ?? undefined) : ((same("sellPriceCents") as number | null) ?? undefined),
      sellCurrency: priceGiven ? input.sellCurrency : ((same("sellCurrency") as string | null) ?? undefined),
      clientRef: (same("clientRef") as string | null) ?? undefined,
      salesNotes: (same("salesNotes") as string | null) ?? undefined,
      dueDate: (same("dueDate") as Date | null) ?? undefined,
      salesOwnerId: (same("salesOwnerId") as string | null) ?? request.ownerId ?? undefined,
    });
    applied += outcome.nights;
    // A requested room now blocked has to be held at the hotel too (doc §4.8).
    if (input.state === "REQUESTED" && input.action === "BLOCK") {
      await ensureBlockTasks(tx, {
        actorId,
        eventId,
        clientId: request.clientId,
        salesRequestId: input.id,
        slotIds: rect.slotIds,
        checkIn: rect.checkIn,
        checkOut: rect.checkOut,
        blockExpiry: input.blockExpiry ? parseDay(input.blockExpiry) : undefined,
      });
    }
    // A request that became a block or a sale is not also still a request.
    if (input.state === "REQUESTED" && input.action !== "WITHDRAW_REQUEST") {
      await applyInventoryChange(tx, actorId, {
        eventId,
        slotIds: rect.slotIds,
        checkIn: rect.checkIn,
        checkOut: rect.checkOut,
        action: "WITHDRAW_REQUEST",
        clientId: request.clientId,
        reason: "Became a block or a sale on the sales request",
      });
    }
  }
  const category = await tx.roomCategory.findUniqueOrThrow({
    where: { id: input.categoryId },
    select: { name: true, property: { select: { name: true } } },
  });
  await logAudit(tx, {
    actorId: actorId,
    entity: "SalesRequest",
    entityId: input.id,
    summary: `${changeVerbs[input.action]}: ${category.name}, ${category.property.name} — ${applied} room-nights`,
  });
  return { nights: applied };
}

export const clientContractingValues = z.object(Object.fromEntries(clientContractingKeys.map((key) => [key, z.string().max(5000)])) as Record<
  (typeof clientContractingKeys)[number],
  z.ZodString
>);

/** The client's contracting details for a request, as they are now — for their link and their rate card. */
export async function clientContracting(db: Prisma.TransactionClient | PrismaClient, requestId: string) {
  const request = await db.salesRequest.findUniqueOrThrow({
    where: { id: requestId },
    select: {
      ...Object.fromEntries(clientContractingKeys.map((key) => [key, true])),
      contractingSubmittedAt: true,
      client: { select: Object.fromEntries(clientCompanyKeys.map((key) => [key, true])) },
    } as const,
  });
  // Nothing on the request yet: start from what the client already gave us
  // last time (doc §4.10), so they only check it rather than type it again.
  const own = request as unknown as Record<string, string | null>;
  const blankRequest = !request.contractingSubmittedAt && clientContractingKeys.every((key) => !own[key]?.trim());
  const fromClient = (request.client ?? {}) as unknown as Record<string, string | null>;
  return {
    submittedAt: request.contractingSubmittedAt as Date | null,
    values: Object.fromEntries(
      clientContractingKeys.map((key) => [key, (blankRequest ? fromClient[key] : own[key]) ?? ""]),
    ) as Record<(typeof clientContractingKeys)[number], string>,
  };
}

/**
 * The client sends their contracting details — through the contracting link,
 * or from their rate card (doc §4.11): they land on the request, the history
 * says so, and the account manager is told. Call deliverImmediate after.
 */
export async function saveClientContracting(
  tx: Prisma.TransactionClient,
  requestId: string,
  values: z.infer<typeof clientContractingValues>,
  via: "through the link" | "from the rate card",
) {
  if (!values.tradeName.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: "Please give your company's trade name." });
  const before = await tx.salesRequest.findUniqueOrThrow({ where: { id: requestId }, include });
  const data = Object.fromEntries(clientContractingKeys.map((key) => [key, blank(values[key])]));
  const after = await tx.salesRequest.update({ where: { id: requestId }, data: { ...data, contractingSubmittedAt: new Date() }, include });
  await logAudit(tx, {
    actorId: null,
    entity: "SalesRequest",
    entityId: requestId,
    summary: `Contracting details sent by the client, ${via}`,
    changes: diffFields(readable(before), readable(after), historyFields),
  });
  // Kept on the client too, for their next request and contract (doc §4.10).
  const companySelect = Object.fromEntries(clientCompanyKeys.map((key) => [key, true])) as Record<ClientCompanyKey, true>;
  const clientBefore = await tx.client.findUniqueOrThrow({ where: { id: before.clientId }, select: companySelect });
  const clientAfter = await tx.client.update({
    where: { id: before.clientId },
    data: Object.fromEntries(clientCompanyKeys.map((key) => [key, blank(values[key])])),
    select: companySelect,
  });
  const clientChanges = diffFields(clientBefore, clientAfter, clientCompanyFields.map(({ key, label }) => ({ key, label })));
  if (clientChanges) {
    await logAudit(tx, { actorId: null, entity: "Client", entityId: before.clientId, summary: `Contracting details sent by the client, ${via}`, changes: clientChanges });
  }
  // The people they named — contact persons and signatories — become the client's contacts (the owner, 2026-11-27).
  const added = await addClientContacts(
    tx,
    before.clientId,
    before.ownerId,
    [
      ...splitContractContacts(values.contractContacts).map((person) => ({ name: person.name, title: person.jobTitle, email: person.email })),
      { name: values.signatory1Name, title: values.signatory1Designation ? `${values.signatory1Designation} — signatory` : "Signatory", email: "" },
      { name: values.signatory2Name, title: values.signatory2Designation ? `${values.signatory2Designation} — signatory` : "Signatory", email: "" },
    ],
    `From their contracting details, ${via}`,
  );
  await notify(tx, {
    to: [before.ownerId, ...before.coOwners.map((one) => one.id)],
    actorId: null,
    kind: "SALES_CONTRACTING_SENT",
    title: `${before.client.name} sent their contracting details`,
    body: added.length ? `Added to their contacts: ${added.join(", ")}` : null,
    link: `/sales/${requestId}`,
  });
}

/**
 * People a client named — in their contracting details — put on the client's
 * contacts (the owner, 2026-11-27: "when a client sends any contact details
 * this needs to be added to the database"). Someone already there — the same
 * email, or with no email the same name — is not added twice; only their
 * empty job title or email is filled. Returns the names added or updated.
 */
export async function addClientContacts(
  tx: Prisma.TransactionClient,
  clientId: string,
  accountManagerId: string | null,
  people: { name: string; title: string; email: string }[],
  comment: string,
) {
  const existing = await tx.clientContact.findMany({ where: { clientId }, select: { id: true, name: true, title: true, email: true } });
  const done: string[] = [];
  for (const person of people) {
    const name = person.name.trim();
    // "n/a", "-", "none", "tbc" in a box are no one.
    if (!name || /^(n\/?a|-+|none|tbc|tbd|\.+)$/i.test(name)) continue;
    const email = person.email.trim().toLowerCase();
    const title = person.title.trim();
    const same = existing.find((one) => (email && one.email?.trim().toLowerCase() === email) || one.name.trim().toLowerCase() === name.toLowerCase());
    if (same) {
      const fill = { ...(!same.title && title && { title }), ...(!same.email && email && { email }) };
      if (Object.keys(fill).length) {
        await tx.clientContact.update({ where: { id: same.id }, data: fill });
        Object.assign(same, fill);
        done.push(name);
      }
      continue;
    }
    const made = await tx.clientContact.create({
      data: { clientId, name, title: title || null, email: email || null, accountManagerId, comments: comment },
      select: { id: true, name: true, title: true, email: true },
    });
    existing.push(made);
    done.push(name);
  }
  if (done.length) {
    await logAudit(tx, { actorId: null, entity: "Client", entityId: clientId, summary: `Contacts added from what the client sent: ${done.join(", ")}` });
  }
  return done;
}

/**
 * Move a request to another stage — the one way a stage changes. A request is
 * marked Signed only once the client's contract is registered against it
 * (doc §4.11): signed means there is a contract to collect payments under.
 */
export async function moveStage(tx: Prisma.TransactionClient, actorId: string | null, id: string, stage: SalesRequestStage, lostReason?: LostReason) {
  const before = await tx.salesRequest.findUniqueOrThrow({ where: { id }, include });
  if (before.stage === stage && (stage !== "LOST" || !lostReason || lostReason === before.lostReason)) return before;
  // A proposal is a rate card: from Initial interest or Specify, Proposal sent needs one sent (doc §4.11).
  if (stage === "PROPOSAL_SENT" && (before.stage === "INITIAL_INTEREST" || before.stage === "SPECIFY")) {
    const sent = await tx.rateCard.count({ where: { salesRequestId: id, shareToken: { not: null } } });
    if (!sent) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Send the client a rate card first — making a rate card's link moves the request to Proposal sent on its own.",
      });
    }
  }
  if (stage === "CONTRACTED") {
    if (!before.eventId) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Choose the event under Details first — a signed request needs the client's contract, and a contract is for an event." });
    }
    const contracts = await tx.contract.count({ where: { salesRequestId: id, party: "CLIENT" } });
    if (contracts === 0) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Register the client's contract before marking the request contracted." });
    }
  }
  const closing = isClosed(stage);
  const after = await tx.salesRequest.update({
    where: { id },
    data: {
      stage,
      closedOn: closing ? (before.closedOn && isClosed(before.stage) ? before.closedOn : today()) : null,
      ...(stage === "PROPOSAL_SENT" && !before.proposalSentOn && { proposalSentOn: today() }),
      lostReason: stage === "LOST" ? (lostReason ?? before.lostReason ?? "DECLINED") : null,
      // A closed request waits on nothing (doc §4.11).
      ...(closing && { waitingOn: null, waitingSince: null }),
    },
    include,
  });
  await logAudit(tx, {
    actorId,
    entity: "SalesRequest",
    entityId: id,
    summary: `Stage: ${salesStageLabels[before.stage]} → ${salesStageLabels[stage]}${stage === "LOST" ? ` (${lostReasonLabels[lostReason ?? before.lostReason ?? "DECLINED"]})` : ""}`,
  });
  return after;
}

/** Tie one of the client's contracts for the request's event to the request. */
async function tieContract(tx: Prisma.TransactionClient, actorId: string, requestId: string, contractId: string) {
  const [request, contract] = await Promise.all([
    tx.salesRequest.findUniqueOrThrow({ where: { id: requestId }, select: { clientId: true, eventId: true } }),
    tx.contract.findUniqueOrThrow({ where: { id: contractId }, select: { party: true, clientId: true, eventId: true, salesRequestId: true, name: true } }),
  ]);
  if (contract.party !== "CLIENT" || contract.clientId !== request.clientId || contract.eventId !== request.eventId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "That contract is not this client's for this event." });
  }
  if (contract.salesRequestId === requestId) return;
  if (contract.salesRequestId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "That contract belongs to another sales request." });
  }
  await tx.contract.update({ where: { id: contractId }, data: { salesRequestId: requestId } });
  await logAudit(tx, { actorId, entity: "SalesRequest", entityId: requestId, summary: `Contract tied to the request: ${contract.name}` });
}

/** What sourcing a request starts from (doc §4.11): the places to be close to, and what is wanted. */
async function sourcingContext(db: PrismaClient, id: string, locationId?: string | null) {
  const found = await db.salesRequest.findUniqueOrThrow({
    where: { id },
    include: {
      lines: true,
      closeTo: { select: { name: true, latitude: true, longitude: true } },
      closeToPoints: { select: { label: true, latitude: true, longitude: true } },
      locations: {
        include: {
          lines: true,
          closeTo: { select: { name: true, latitude: true, longitude: true } },
          points: { select: { label: true, latitude: true, longitude: true } },
        },
      },
      event: {
        select: {
          id: true,
          name: true,
          placesOfInterest: { select: { name: true, category: true, latitude: true, longitude: true, layer: { select: { measured: true } } } },
        },
      },
    },
  });
  // A sourcing task is for one location: only its places and its units (doc §4.11).
  const location = locationId ? found.locations.find((one) => one.id === locationId) : undefined;
  const request = location ? { ...found, lines: location.lines, closeTo: location.closeTo, closeToPoints: location.points } : found;
  const chosen = [
    ...request.closeTo.map((place) => ({ label: place.name, latitude: place.latitude, longitude: place.longitude })),
    ...request.closeToPoints,
  ];
  const targets = chosen.length
    ? chosen
    : measuredPlaces(request.event?.placesOfInterest ?? []).map((place) => ({ label: place.name, latitude: place.latitude, longitude: place.longitude }));
  const wanted = {
    units: Math.max(0, ...request.lines.map((line) => line.rooms)),
    apartments: request.lines.some((line) => /apartment|studio/i.test(line.roomType ?? "")),
    hotelRooms: request.lines.some((line) => line.roomType && !/apartment|studio/i.test(line.roomType)),
    budgetCents: request.budgetCents,
    budgetCurrency: request.budgetCurrency,
    budgetPerNight: request.budgetBasis === "PER_ROOM_NIGHT",
  };
  return { request, chosen, targets, wanted };
}

export const salesRouter = createTRPCRouter({
  /**
   * The Sales requests page (doc §4.11): open ones by default, filtered by
   * event, account manager, and whether a follow-up is due.
   */
  list: protectedProcedure
    .input(
      z.object({
        show: z.enum(["open", "closed", "all"]).default("open"),
        eventId: z.string().optional(),
        ownerId: z.string().optional(),
        dueOnly: z.boolean().default(false),
        q: z.string().max(200).default(""),
      }),
    )
    .query(async ({ ctx, input }) => {
      const q = input.q.trim();
      const where: Prisma.SalesRequestWhereInput = {
        ...(input.show === "open" && { stage: { in: openStages } }),
        ...(input.show === "closed" && { stage: { notIn: openStages } }),
        ...(input.eventId && { eventId: input.eventId }),
        // Theirs as the main account manager, or one of the others (2026-11-27).
        ...(input.ownerId && { AND: [{ OR: [{ ownerId: input.ownerId }, { coOwners: { some: { id: input.ownerId } } }] }] }),
        ...(input.dueOnly && { followUpOn: { lte: today() }, stage: { in: openStages } }),
        ...(q && {
          OR: [
            { client: { name: { contains: q, mode: "insensitive" } } },
            { client: { shortName: { contains: q, mode: "insensitive" } } },
            { contact: { name: { contains: q, mode: "insensitive" } } },
            { description: { contains: q, mode: "insensitive" } },
          ],
        }),
      };
      const requests = await ctx.db.salesRequest.findMany({
        where,
        orderBy: [{ followUpOn: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
        take: 500,
        include,
      });
      // The nights held for each request, counted from the room-nights
      // themselves (doc §4.11) — never stored on the request.
      const counts = requests.length
        ? await ctx.db.roomNight.groupBy({
            by: ["salesRequestId", "salesState"],
            where: { salesRequestId: { in: requests.map((request) => request.id) }, salesState: { in: ["BLOCKED", "SOLD"] } },
            _count: { _all: true },
          })
        : [];
      const count = (id: string, state: "BLOCKED" | "SOLD") =>
        counts.find((row) => row.salesRequestId === id && row.salesState === state)?._count._all ?? 0;
      // Answers from the client on a rate card nobody in the team has opened yet (doc §4.11).
      const unseen = requests.length
        ? await ctx.db.rateCardResponse.findMany({
            where: { seenAt: null, salesRequestId: { in: requests.map((request) => request.id) } },
            select: { salesRequestId: true },
          })
        : [];
      return requests.map((request) => ({
        ...request,
        newAnswers: unseen.filter((response) => response.salesRequestId === request.id).length,
        nightsBlocked: count(request.id, "BLOCKED"),
        nightsSold: count(request.id, "SOLD"),
      }));
    }),

  /**
   * The rooms behind a request (doc §4.11): the room-nights held for it and
   * the nights it has asked about, by property, room category and state,
   * worked out from the inventory each time it is asked. Also counts the
   * client's holds and requests on the event that belong to no request yet.
   */
  rooms: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const request = await ctx.db.salesRequest.findUniqueOrThrow({
        where: { id: input.id },
        select: { clientId: true, eventId: true },
      });
      if (!request.eventId) return null;
      const category = { select: { id: true, name: true, property: { select: { id: true, name: true } } } } as const;
      const [held, requested, looseHolds, looseRequests] = await Promise.all([
        ctx.db.roomNight.findMany({
          where: { salesRequestId: input.id },
          select: {
            date: true,
            slotId: true,
            salesState: true,
            blockExpiry: true,
            sellPriceCents: true,
            sellCurrency: true,
            slot: { select: { category } },
          },
        }),
        ctx.db.roomNightRequest.findMany({
          where: { salesRequestId: input.id },
          select: {
            sellPriceCents: true,
            sellCurrency: true,
            roomNight: { select: { date: true, slotId: true, slot: { select: { category } } } },
          },
        }),
        ctx.db.roomNight.count({
          where: {
            eventId: request.eventId,
            clientId: request.clientId,
            salesState: { in: ["BLOCKED", "SOLD"] },
            salesRequestId: null,
          },
        }),
        ctx.db.roomNightRequest.count({
          where: { clientId: request.clientId, roomNight: { eventId: request.eventId }, salesRequestId: null },
        }),
      ]);
      type State = "REQUESTED" | "BLOCKED" | "SOLD" | "CANCELLED";
      type Row = {
        categoryId: string;
        propertyId: string;
        propertyName: string;
        categoryName: string;
        state: State;
        nights: number;
        rooms: Set<string>;
        from: Date;
        to: Date;
        blockExpiry: Date | null;
        prices: Set<string>;
        valueCents: number;
        currency: string | null;
      };
      const rows = new Map<string, Row>();
      const add = (
        night: { date: Date; slotId: string; slot: { category: { id: string; name: string; property: { id: string; name: string } } } },
        state: State,
        extra: { blockExpiry?: Date | null; sellPriceCents: number | null; sellCurrency: string | null },
      ) => {
        const { category } = night.slot;
        const key = `${category.id}|${state}`;
        const row =
          rows.get(key) ??
          ({
            categoryId: category.id,
            propertyId: category.property.id,
            propertyName: category.property.name,
            categoryName: category.name,
            state,
            nights: 0,
            rooms: new Set<string>(),
            from: night.date,
            to: night.date,
            blockExpiry: null,
            prices: new Set<string>(),
            valueCents: 0,
            currency: null,
          } satisfies Row);
        row.nights += 1;
        row.rooms.add(night.slotId);
        if (night.date < row.from) row.from = night.date;
        if (night.date > row.to) row.to = night.date;
        // The earliest a block runs out is the one to watch.
        if (extra.blockExpiry && (!row.blockExpiry || extra.blockExpiry < row.blockExpiry)) row.blockExpiry = extra.blockExpiry;
        row.prices.add(extra.sellPriceCents !== null && extra.sellCurrency ? `${extra.sellPriceCents} ${extra.sellCurrency}` : "");
        if (extra.sellPriceCents !== null && extra.sellCurrency) {
          row.valueCents += extra.sellPriceCents;
          row.currency = extra.sellCurrency;
        }
        rows.set(key, row);
      };
      for (const night of held) {
        if (night.salesState === "BLOCKED" || night.salesState === "SOLD" || night.salesState === "CANCELLED") {
          add(night, night.salesState, night);
        }
      }
      for (const claim of requested) add(claim.roomNight, "REQUESTED", claim);
      const order = { SOLD: 0, BLOCKED: 1, REQUESTED: 2, CANCELLED: 3 } as const;
      return {
        eventId: request.eventId,
        loose: looseHolds + looseRequests,
        rows: [...rows.values()]
          .sort((a, b) => a.propertyName.localeCompare(b.propertyName) || a.categoryName.localeCompare(b.categoryName) || order[a.state] - order[b.state])
          .map(({ rooms, prices, valueCents, currency, ...row }) => {
            // One price for every night is offered again when the rooms move on;
            // a mix is not guessed at.
            const [only] = prices.size === 1 ? [...prices] : [""];
            const [cents, code] = only ? only.split(" ") : [];
            return {
              ...row,
              rooms: rooms.size,
              price: cents && code ? { cents: Number(cents), currency: code } : null,
              // A value only means something when every night is priced in one currency.
              value: currency && !prices.has("") && new Set([...prices].map((p) => p.split(" ")[1])).size === 1 ? { cents: valueCents, currency } : null,
            };
          }),
      };
    }),

  /** The room categories an event has in inventory, for adding rooms to a request. */
  roomOptions: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const request = await ctx.db.salesRequest.findUniqueOrThrow({ where: { id: input.id }, select: { eventId: true } });
      if (!request.eventId) return [];
      // The room categories of the properties on the event's list (doc §3.6),
      // and any other with nights here.
      const slots = await ctx.db.roomNight.groupBy({ by: ["slotId"], where: { eventId: request.eventId } });
      const categories = await ctx.db.roomCategory.findMany({
        where: {
          OR: [
            { unitCount: { gt: 0 }, property: { scoutingEntries: { some: { eventId: request.eventId, status: { not: "REJECTED" } } } } },
            { slots: { some: { id: { in: slots.map((slot) => slot.slotId) } } } },
          ],
        },
        select: { id: true, name: true, property: { select: { name: true } } },
        orderBy: [{ property: { name: "asc" } }, { sortOrder: "asc" }],
      });
      return categories.map((category) => ({ id: category.id, label: `${category.property.name} · ${category.name}` }));
    }),

  /**
   * How many rooms of a category could be given to this request for the whole
   * stay — held by no other client on any night — and how
   * many of those we have bought.
   */
  availability: protectedProcedure
    .input(z.object({ id: z.string(), categoryId: z.string(), checkIn: dayRequired, checkOut: dayRequired }))
    .query(async ({ ctx, input }) => {
      const request = await ctx.db.salesRequest.findUniqueOrThrow({ where: { id: input.id }, select: { clientId: true, eventId: true } });
      if (!request.eventId) return null;
      const checkIn = parseDay(input.checkIn);
      const checkOut = parseDay(input.checkOut);
      if (checkOut <= checkIn) return null;
      const rooms = await roomsFor(ctx.db, { eventId: request.eventId, categoryId: input.categoryId, clientId: request.clientId, checkIn, checkOut });
      return {
        total: rooms.length,
        free: rooms.filter((room) => room.free).length,
        freeBought: rooms.filter((room) => room.free && room.bought).length,
        alreadyTheirs: rooms.filter((room) => room.theirs).length,
      };
    }),

  /**
   * Request, block or sell rooms for this request, straight into the event's
   * inventory (doc §4.11). The rooms are picked for the rep — free for every
   * night of the stay; the rooms the client already has the night before or
   * after first, so a stay in periods stays in the same rooms; then bought
   * ones, then lowest room numbers — and the
   * change goes through the same rules, ledger and undo as the stock sheet.
   */
  addRooms: protectedProcedure
    .input(addRoomsInput)
    .mutation(({ ctx, input }) => ctx.db.$transaction((tx) => addRoomsTx(tx, ctx.session.user.id, input), { timeout: 30_000 })),

  /**
   * Move a request's rooms on, a room category at a time (doc §4.11): a
   * request becomes a block or a sale, a block becomes a sale, is extended or
   * released, a sale is cancelled. Applied through the inventory's own rules,
   * one ledger entry per run of dates.
   */
  changeRooms: protectedProcedure
    .input(changeRoomsInput)
    .mutation(({ ctx, input }) => ctx.db.$transaction((tx) => changeRoomsTx(tx, ctx.session.user.id, input), { timeout: 60_000 })),

  /**
   * Tie the client's holds and requests on the event that belong to no request
   * yet — made on the stock sheet, or before requests held nights — to this one.
   */
  tieLooseRooms: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const request = await tx.salesRequest.findUniqueOrThrow({ where: { id: input.id }, select: { clientId: true, eventId: true } });
        if (!request.eventId) throw new TRPCError({ code: "BAD_REQUEST", message: "This request has no event." });
        const loose = await tx.roomNight.findMany({
          where: { eventId: request.eventId, clientId: request.clientId, salesState: { in: ["BLOCKED", "SOLD"] }, salesRequestId: null },
        });
        const holds = await tx.roomNight.updateMany({
          where: { id: { in: loose.map((night) => night.id) } },
          data: { salesRequestId: input.id },
        });
        const claims = await tx.roomNightRequest.updateMany({
          where: { clientId: request.clientId, roomNight: { eventId: request.eventId }, salesRequestId: null },
          data: { salesRequestId: input.id },
        });
        if (loose.length) {
          // A change to a room-night is never unrecorded (§4.5.8).
          await tx.ledgerEntry.create({
            data: {
              eventId: request.eventId,
              actorId: ctx.session.user.id,
              axis: "SALES",
              nightCount: loose.length,
              summary: `Tied ${loose.length} room-nights to a sales request.`,
              undoable: true,
              beforeSnapshot: loose.map((night) => snapshotNight(night)),
              nights: { connect: loose.map((night) => ({ id: night.id })) },
            },
          });
        }
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "SalesRequest",
          entityId: input.id,
          summary: `Tied the client's rooms on this event to this request: ${holds.count} held room-nights, ${claims.count} requested`,
        });
        return { holds: holds.count, requests: claims.count };
      }),
    ),

  /** A client's requests, for its own page. */
  forClient: protectedProcedure
    .input(z.object({ clientId: z.string() }))
    .query(({ ctx, input }) =>
      ctx.db.salesRequest.findMany({
        where: { clientId: input.clientId },
        orderBy: { createdAt: "desc" },
        include,
      }),
    ),

  /**
   * The rates this client was offered for these rooms (the owner, 2026-12-08:
   * "If it's just one room and I wanna do it manually, it would be possible to
   * choose the rates that we offered to the client? possibly from the rate
   * card, proposal or the draft agreement"). Every offer on the request but a
   * withdrawn one — an offer is what the proposal shows and the agreement is
   * drawn up from — and its rate cards' selling rates, for the hotel of the
   * chosen rooms: the same room type first, then the hotel's others, since a
   * room swapped late (one meeting room for another) keeps the agreed rate.
   */
  offeredRates: protectedProcedure
    .input(z.object({ salesRequestId: z.string(), slotIds: z.array(z.string()).max(2000) }))
    .query(async ({ ctx, input }) => {
      const slots = await ctx.db.roomSlot.findMany({
        where: { id: { in: input.slotIds } },
        select: { categoryId: true, category: { select: { propertyId: true } } },
      });
      const categoryIds = new Set(slots.map((slot) => slot.categoryId));
      const propertyIds = [...new Set(slots.map((slot) => slot.category.propertyId))];
      if (!propertyIds.length) return [];
      const onHotel = { category: { propertyId: { in: propertyIds } } };
      const [offers, cards] = await Promise.all([
        ctx.db.offer.findMany({
          where: { salesRequestId: input.salesRequestId, status: { not: "WITHDRAWN" } },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            status: true,
            currency: true,
            createdAt: true,
            agreementText: true,
            lines: {
              where: onHotel,
              orderBy: { position: "asc" },
              select: { categoryId: true, rateCents: true, category: { select: { name: true } } },
            },
          },
        }),
        ctx.db.rateCard.findMany({
          where: { salesRequestId: input.salesRequestId },
          orderBy: { createdAt: "desc" },
          select: {
            name: true,
            currency: true,
            properties: {
              where: { propertyId: { in: propertyIds } },
              select: {
                lines: {
                  where: { sellingCents: { not: null } },
                  orderBy: { position: "asc" },
                  select: { categoryId: true, name: true, sellingCents: true },
                },
              },
            },
          },
        }),
      ]);
      type Rate = { cents: number; currency: string; room: string; sameRoom: boolean; from: string };
      const rates: Rate[] = [];
      for (const offer of offers) {
        const what = `${offer.agreementText ? "Agreement" : "Offer"} of ${formatDate(offer.createdAt)}${
          offer.status === "SIGNED" ? ", signed" : offer.status === "TRUSTED" ? ", trusted" : ""
        }`;
        for (const line of offer.lines) {
          rates.push({
            cents: line.rateCents,
            currency: offer.currency,
            room: line.category.name,
            sameRoom: categoryIds.has(line.categoryId),
            from: what,
          });
        }
      }
      for (const card of cards) {
        for (const line of card.properties.flatMap((property) => property.lines)) {
          rates.push({
            cents: line.sellingCents!,
            currency: card.currency,
            room: line.name,
            sameRoom: line.categoryId !== null && categoryIds.has(line.categoryId),
            from: `Rate card “${card.name}”`,
          });
        }
      }
      // One chip per rate, room type and source — an offer lists the same rate once per stay.
      const seen = new Set<string>();
      return rates
        .filter((rate) => {
          const key = [rate.cents, rate.currency, rate.room, rate.from].join("|");
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .sort((a, b) => Number(b.sameRoom) - Number(a.sameRoom))
        .slice(0, 12);
    }),

  byId: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(({ ctx, input }) =>
      ctx.db.salesRequest.findUnique({
        where: { id: input.id },
        include: {
          ...include,
          client: { select: { id: true, name: true, shortName: true, contacts: { orderBy: { name: "asc" }, select: { id: true, name: true, title: true } } } },
          // Its tasks — the sourcing task, and the hotel contact tasks it led to (doc §4.11); someone else's private ones never.
          tasks: {
            where: visibleTo(ctx.session.user.id),
            orderBy: { createdAt: "asc" },
            select: {
              id: true,
              title: true,
              status: true,
              outcome: true,
              type: { select: { name: true } },
              property: { select: { name: true } },
              assignees: { select: { id: true, name: true, email: true } },
            },
          },
        },
      }),
    ),

  /**
   * Register a client's initial interest. The client is an existing one, or a
   * new one named here — an enquiry often comes from a company we have never
   * dealt with.
   */
  create: protectedProcedure
    .input(
      requestInput.extend({
        clientId: z.string().optional(),
        newClientName: z.string().max(200).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const { clientId: chosen, newClientName, ...fields } = input;
        let clientId = chosen;
        if (!clientId) {
          const name = newClientName?.trim();
          if (!name) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose the client, or name a new one." });
          const existing = await tx.client.findFirst({ where: { name: { equals: name, mode: "insensitive" } } });
          if (existing) {
            clientId = existing.id;
          } else {
            const created = await tx.client.create({ data: { name } });
            clientId = created.id;
            await logAudit(tx, { actorId: ctx.session.user.id, entity: "Client", entityId: clientId, summary: "Added" });
          }
        }
        await checkContact(tx, fields.contactId, clientId);
        // An addendum is for its contract's event, which it takes if none was chosen (doc §4.11).
        const addendumEvent = await checkAddendum(tx, fields.amendsContractId, clientId, fields.eventId);
        const request = await tx.salesRequest.create({
          data: { ...(dataFrom(fields) as Prisma.SalesRequestUncheckedCreateInput), clientId, ...(addendumEvent && { eventId: addendumEvent }) },
          include,
        });
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "SalesRequest",
          entityId: request.id,
          summary: request.amendsContract ? `Addendum to ${request.amendsContract.name} registered` : "Initial interest registered",
        });
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "Client",
          entityId: clientId,
          summary: `Sales request added${request.event ? ` for ${request.event.name}` : ""}`,
        });
        return request;
      }),
    ),

  /** Change any part of a request; the history records what changed. */
  update: protectedProcedure
    .input(requestInput.extend({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const updated = await ctx.db.$transaction(async (tx) => {
        const { id, ...fields } = input;
        const before = await tx.salesRequest.findUniqueOrThrow({ where: { id }, include });
        await checkContact(tx, fields.contactId, before.clientId);
        const data = dataFrom(fields);
        const contractId = fields.amendsContractId !== undefined ? fields.amendsContractId : before.amendsContractId;
        const eventId = fields.eventId !== undefined ? fields.eventId || null : before.eventId;
        const addendumEvent = await checkAddendum(tx, contractId, before.clientId, eventId);
        if (addendumEvent && !eventId) data.eventId = addendumEvent;
        let after = await tx.salesRequest.update({ where: { id }, data, include });
        // Made the main account manager: no longer among the others.
        if (after.ownerId && after.coOwners.some((one) => one.id === after.ownerId)) {
          after = await tx.salesRequest.update({ where: { id }, data: { coOwners: { disconnect: { id: after.ownerId } } }, include });
        }
        const changes = diffFields(readable(before), readable(after), historyFields);
        if (changes) {
          await logAudit(tx, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: id, summary: "Updated", changes });
        }
        // A sales request given its event only now gets its sourcing task now (doc §4.11).
        if (after.eventId && after.eventId !== before.eventId) await ensureSourcingTask(tx, id, ctx.session.user.id);
        return after;
      });
      await deliverImmediate(ctx.db);
      return updated;
    }),

  /**
   * The other account managers on a request, beside the main one (the owner,
   * 2026-11-27): replaced as a whole; the main one is never among them.
   */
  setCoOwners: protectedProcedure.input(z.object({ id: z.string(), userIds: z.array(z.string()).max(20) })).mutation(async ({ ctx, input }) => {
    const before = await ctx.db.salesRequest.findUniqueOrThrow({ where: { id: input.id }, select: { ownerId: true, coOwners: { select: { id: true, name: true, email: true } } } });
    const ids = [...new Set(input.userIds)].filter((id) => id !== before.ownerId);
    const after = await ctx.db.salesRequest.update({
      where: { id: input.id },
      data: { coOwners: { set: ids.map((id) => ({ id })) } },
      select: { coOwners: { select: { name: true, email: true } } },
    });
    const names = (list: { name: string | null; email: string | null }[]) => list.map((one) => one.name ?? one.email).join(", ") || "none";
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: input.id, summary: "Other account managers changed", changes: `${names(before.coOwners)} → ${names(after.coOwners)}` });
    return { ok: true };
  }),

  /**
   * Move a request to another stage. Moving to *Proposal sent* dates the
   * proposal today unless a date is already there; closing it dates the close,
   * and reopening clears that — a request is closed only while its stage says so.
   */
  setStage: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        stage: z.nativeEnum(SalesRequestStage),
        /** Why, when closing it as Lost/Declined. */
        lostReason: z.nativeEnum(LostReason).optional(),
        /** Signing under one of the client's contracts for the event not yet tied to a request: it is tied to this one. */
        contractId: z.string().optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        if (input.contractId) await tieContract(tx, ctx.session.user.id, input.id, input.contractId);
        return moveStage(tx, ctx.session.user.id, input.id, input.stage, input.lostReason);
      }),
    ),

  /**
   * Say what an open request is waiting on — the contract sent, the client's
   * approval, or pending — or clear it (doc §4.11, 2026-10-30). Its stage is
   * left as it is.
   */
  setWaiting: protectedProcedure
    .input(z.object({ id: z.string(), waitingOn: z.nativeEnum(WaitingOn).nullable() }))
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const before = await tx.salesRequest.findUniqueOrThrow({ where: { id: input.id }, select: { stage: true, waitingOn: true } });
        if (isClosed(before.stage) && input.waitingOn) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "The request is closed — reopen it first." });
        }
        if (before.waitingOn === input.waitingOn) return;
        await tx.salesRequest.update({
          where: { id: input.id },
          data: { waitingOn: input.waitingOn, waitingSince: input.waitingOn ? today() : null },
        });
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "SalesRequest",
          entityId: input.id,
          summary: input.waitingOn ? `Marked as ${waitingOnLabels[input.waitingOn]}` : `No longer marked ${waitingOnLabels[before.waitingOn!]}`,
        });
      }),
    ),

  // --- The client's contracting link (doc §4.11) --------------------------------

  /**
   * Make a link for the client to fill in their contracting details. Making a
   * new one replaces the old: its address changes, so the old one stops working.
   */
  makeContractingLink: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const updated = await ctx.db.salesRequest.update({
        where: { id: input.id },
        data: { contractingToken: randomBytes(24).toString("base64url"), contractingLinkMadeAt: new Date() },
        select: { contractingToken: true },
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: input.id, summary: "Contracting link made" });
      return updated;
    }),

  /** Switch the link off: it then opens nothing. The details already sent stay. */
  switchOffContractingLink: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.salesRequest.update({ where: { id: input.id }, data: { contractingToken: null } });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: input.id, summary: "Contracting link switched off" });
    }),

  /**
   * What the client's page shows, found by the link's code alone — no sign-in.
   * Only their own company details and who we are dealing with: nothing else
   * on the request is sent to the browser.
   */
  contractingForm: publicProcedure
    .input(z.object({ token: z.string().min(20).max(100) }))
    .query(async ({ ctx, input }) => {
      const request = await ctx.db.salesRequest.findUnique({
        where: { contractingToken: input.token },
        select: { id: true, client: { select: { name: true } }, event: { select: { name: true } } },
      });
      if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "This link is not in use any more." });
      // Starts from the client's details on file when the request has none yet (doc §4.10).
      const { submittedAt, values } = await clientContracting(ctx.db, request.id);
      return { clientName: request.client.name, eventName: request.event?.name ?? null, submittedAt, values };
    }),

  /** The client sends the form: it lands on the request, and the history says so. */
  submitContracting: publicProcedure
    .input(
      z.object({
        token: z.string().min(20).max(100),
        values: clientContractingValues,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const request = await ctx.db.salesRequest.findUnique({ where: { contractingToken: input.token }, select: { id: true } });
      if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "This link is not in use any more." });
      await ctx.db.$transaction((tx) => saveClientContracting(tx, request.id, input.values, "through the link"));
      await deliverImmediate(ctx.db);
      return { ok: true };
    }),

  /**
   * Delete a request that went nowhere (doc §4.11) — an enquiry made by
   * mistake, or twice. One with rooms in inventory or a contract is refused:
   * those are closed (Lost, Released…) so what happened stays on record. Its
   * tasks stay, no longer tied to it; what it notified about is cleared.
   */
  remove: protectedProcedure.input(z.object({ id: z.string() })).mutation(({ ctx, input }) =>
    ctx.db.$transaction(async (tx) => {
      const request = await tx.salesRequest.findUniqueOrThrow({
        where: { id: input.id },
        select: {
          id: true,
          clientId: true,
          client: { select: { name: true } },
          event: { select: { name: true } },
          _count: { select: { nights: true, nightRequests: true, contracts: true } },
        },
      });
      if (request._count.nights || request._count.nightRequests) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "This request has rooms in inventory — withdraw, release or cancel them first, or close the request as Lost or Released instead.",
        });
      }
      if (request._count.contracts) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This request has a contract, so it cannot be deleted — close it instead." });
      }
      await tx.notification.deleteMany({ where: { link: `/sales/${request.id}` } });
      // Its sourcing task and the hotel contact tasks it led to go with it, unless already done (doc §4.11).
      const sourcing = await tx.task.findMany({
        where: { salesRequestId: request.id, type: { name: { in: ["Sourcing", HOTEL_CONTACT] } }, status: { not: "DONE" } },
        select: { id: true, title: true },
      });
      await tx.task.deleteMany({ where: { id: { in: sourcing.map((task) => task.id) } } });
      for (const task of sourcing) {
        await logAudit(tx, { actorId: ctx.session.user.id, entity: "Task", entityId: task.id, summary: `Task removed with its sales request: ${task.title}` });
      }
      await tx.salesRequest.delete({ where: { id: request.id } });
      await logAudit(tx, {
        actorId: ctx.session.user.id,
        entity: "Client",
        entityId: request.clientId,
        summary: `Sales request deleted${request.event ? ` (${request.event.name})` : ""}`,
      });
      return { ok: true };
    }),
  ),

  // --- The request in detail (doc §4.11) ----------------------------------------

  /** Fill in or change the details — after a call, say. The first time, the enquiry becomes a sales request. */
  saveDetails: protectedProcedure
    .input(detailsInput.extend({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const after = await ctx.db.$transaction(async (tx) => {
        const { id, ...details } = input;
        return (await saveDetails(tx, id, details, { id: ctx.session.user.id, summary: "Details updated" })).after;
      });
      await deliverImmediate(ctx.db);
      return after;
    }),

  /** A link for the client to tell us their needs. A new one replaces the old. */
  makeNeedsLink: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const updated = await ctx.db.salesRequest.update({
      where: { id: input.id },
      data: { needsToken: randomBytes(24).toString("base64url"), needsLinkMadeAt: new Date() },
      select: { needsToken: true },
    });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: input.id, summary: "Needs link made" });
    return updated;
  }),

  switchOffNeedsLink: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    await ctx.db.salesRequest.update({ where: { id: input.id }, data: { needsToken: null } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: input.id, summary: "Needs link switched off" });
  }),

  /** What the client's needs page shows, by the link alone: their name, the event and its places — nothing else of ours. */
  needsForm: publicProcedure.input(z.object({ token: z.string().min(20).max(100) })).query(async ({ ctx, input }) => {
    const request = await ctx.db.salesRequest.findUnique({
      where: { needsToken: input.token },
      include: {
        ...include,
        event: {
          select: {
            id: true,
            name: true,
            country: true,
            startDate: true,
            endDate: true,
            placesOfInterest: {
              select: { id: true, name: true, category: true, latitude: true, longitude: true, layer: { select: { measured: true } } },
              orderBy: { name: "asc" },
            },
            periods: { orderBy: { startDate: "asc" }, select: { name: true, startDate: true, endDate: true } },
          },
        },
      },
    });
    if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "This link is not in use any more." });
    return {
      clientName: request.client.name,
      eventName: request.event?.name ?? null,
      // What they can choose to be close to: the places distances are measured to (doc §3.7).
      places: measuredPlaces(request.event?.placesOfInterest ?? []).map(({ id, name, latitude, longitude }) => ({ id, name, latitude, longitude })),
      currency: currencyForCountry(request.event?.country),
      /** The event's named periods, one click each for a line's dates (doc §3.10). */
      periods: (request.event?.periods ?? []).map((period) => ({ name: period.name, from: dayKey(period.startDate), to: dayKey(period.endDate) })),
      /** Where a first line's dates start: the event's own. */
      stay: request.event ? { checkIn: dayKey(request.event.startDate), checkOut: dayKey(request.event.endDate) } : null,
      submittedAt: request.needsSubmittedAt,
      values: {
        locations: request.locations.map((location) => ({
          id: location.id,
          name: location.name,
          notes: location.notes,
          closeToIds: location.closeTo.map((place) => place.id),
          points: location.points.map(({ label, address, latitude, longitude }) => ({ label, address: address ?? "", latitude, longitude })),
          lines: location.lines.map((line) => ({
            rooms: line.rooms,
            roomType: line.roomType ?? "",
            people: line.people,
            checkIn: line.checkIn ? dayKey(line.checkIn) : "",
            checkOut: line.checkOut ? dayKey(line.checkOut) : "",
          })),
        })),
        budgetCents: request.budgetCents,
        budgetCurrency: request.budgetCurrency,
        budgetBasis: request.budgetBasis,
        closeToOther: request.closeToOther ?? "",
        clientComments: request.clientComments ?? "",
        breakfast: request.breakfast,
        parking: request.parking,
        parkingSpaces: request.parkingSpaces,
      },
    };
  }),

  /**
   * Sourcing a request (doc §4.11): the client's places on a map, and the
   * properties we already have near them, each judged against the request.
   * With no places chosen, the event's own places stand in, and it says so.
   */
  sourcing: protectedProcedure.input(z.object({ id: z.string(), locationId: z.string().nullish() })).query(async ({ ctx, input }) => {
    const { request, chosen, targets, wanted } = await sourcingContext(ctx.db, input.id, input.locationId);
    const onList = new Set(
      request.eventId
        ? (await ctx.db.scoutingEntry.findMany({ where: { eventId: request.eventId }, select: { propertyId: true } })).map((entry) => entry.propertyId)
        : [],
    );
    // Those still to be contacted: an open hotel contact task on this event (doc §4.11).
    const contactTasks = new Map(
      request.eventId
        ? (
            await ctx.db.task.findMany({
              where: { eventId: request.eventId, status: { not: "DONE" }, type: { name: HOTEL_CONTACT }, propertyId: { not: null } },
              select: { id: true, propertyId: true },
            })
          ).map((task) => [task.propertyId!, task.id])
        : [],
    );
    // A rate asked for, for this very request (doc §4.11, 2026-10-18).
    const rateTasks = new Map(
      (
        await ctx.db.task.findMany({
          where: { salesRequestId: request.id, status: { not: "DONE" }, type: { name: GET_RATE }, propertyId: { not: null } },
          select: { id: true, propertyId: true },
        })
      ).map((task) => [task.propertyId!, task.id]),
    );
    // Those that could not help with this very request — closed with why (doc §4.11).
    const declined = new Map(
      (
        await ctx.db.task.findMany({
          where: { salesRequestId: request.id, outcome: { not: null }, propertyId: { not: null } },
          select: { propertyId: true, outcome: true },
        })
      ).map((task) => [task.propertyId!, task.outcome!]),
    );
    // Quoted for this very request (doc §4.11): judged on the quotation, no longer "to be contacted".
    const quotes = new Map<string, { id: string; name: string; rooms: number | null; currency: string; lines: { checkIn: Date; checkOut: Date; rooms: number; rateCents: number }[] }>();
    for (const quote of await ctx.db.quotation.findMany({
      where: { salesRequestId: request.id, status: { not: "DECLINED" } },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, rooms: true, currency: true, scoutingEntry: { select: { propertyId: true } }, lines: { select: { checkIn: true, checkOut: true, rooms: true, rateCents: true } } },
    })) {
      if (!quotes.has(quote.scoutingEntry.propertyId)) quotes.set(quote.scoutingEntry.propertyId, quote);
    }
    const properties = await ctx.db.property.findMany({
      where: { latitude: { not: null }, longitude: { not: null } },
      select: {
        id: true,
        name: true,
        type: true,
        stars: true,
        city: true,
        latitude: true,
        longitude: true,
        totalRooms: true,
        categories: { select: { id: true, unitCount: true, bedrooms: true, indicativePriceMinCents: true, currency: true } },
      },
    });
    // Each category's event rate on the request's event (doc §3.9); the old indicative price only where there is none.
    const rates = request.eventId ? (await eventRates(ctx.db, { propertyIds: properties.map((property) => property.id), eventId: request.eventId })).get(request.eventId) : undefined;
    const priced = (categories: (typeof properties)[number]["categories"]) =>
      categories.map((category) => {
        const rate = rates?.get(category.id);
        return rate
          ? { unitCount: category.unitCount, bedrooms: category.bedrooms, priceCents: rate.minCents, currency: rate.currency }
          : { unitCount: category.unitCount, bedrooms: category.bedrooms, priceCents: category.indicativePriceMinCents, currency: category.currency, indicative: true };
      });
    const suggestions = properties
      .map((property) => {
        const quote = quotes.get(property.id);
        const judged = fit(
          quote
            ? { type: property.type, latitude: property.latitude!, longitude: property.longitude!, categories: quotedAs(quote), stated: null, quoted: true }
            : { type: property.type, latitude: property.latitude!, longitude: property.longitude!, categories: priced(property.categories), stated: property.totalRooms },
          targets,
          wanted,
        );
        return {
          id: property.id,
          name: property.name,
          type: property.type,
          stars: property.stars,
          city: property.city,
          latitude: property.latitude!,
          longitude: property.longitude!,
          onEvent: onList.has(property.id),
          contactTaskId: quote ? null : (contactTasks.get(property.id) ?? null),
          /** Its open contact task, even once quoted — still there to finish. */
          openContactTaskId: contactTasks.get(property.id) ?? null,
          /** Its open get rate task for this request, if a rate was asked for. */
          rateTaskId: quote ? null : (rateTasks.get(property.id) ?? null),
          declined: quote ? null : (declined.get(property.id) ?? null),
          quote: quote ? { id: quote.id, name: quote.name } : null,
          ...judged,
        };
      })
      // Near enough to matter: within reach of one of the places, or already on the event.
      .filter((property) => property.quote !== null || property.onEvent || property.km === null || property.km <= 15)
      .sort((a, b) => {
        const order = { good: 0, unclear: 1, partly: 2, poor: 3 } as const;
        return order[a.verdict] - order[b.verdict] || (a.km ?? 99) - (b.km ?? 99);
      })
      // Every one still to be contacted, then the best of the rest.
      .filter(
        (property, index, all) =>
          property.quote !== null ||
          property.contactTaskId !== null ||
          property.declined !== null ||
          all.slice(0, index).filter((other) => other.contactTaskId === null && other.declined === null).length < 25,
      );
    return {
      eventId: request.eventId,
      eventName: request.event?.name ?? null,
      targets,
      fromEventPlaces: !chosen.length && targets.length > 0,
      wanted,
      suggestions,
    };
  }),

  /**
   * Places to stay near the client's places that we do not have yet (doc
   * §4.11), from Google Maps — or OpenStreetMap while Google is not switched
   * on — each judged against the request as far as the map can tell.
   */
  sourcingDiscover: protectedProcedure
    // 5 km to start with; wider when asked.
    .input(z.object({ id: z.string(), locationId: z.string().nullish(), radiusKm: z.number().min(1).max(30).default(5) }))
    .query(async ({ ctx, input }) => {
    const { targets, wanted } = await sourcingContext(ctx.db, input.id, input.locationId);
    if (targets.length === 0) return { source: null as Source | null, found: [] };
    const kinds = { hotels: wanted.hotelRooms || !wanted.apartments, apartments: wanted.apartments };
    const answered = await Promise.all(targets.slice(0, 4).map((target) => findNearby(target, input.radiusKm, kinds)));
    const results = answered.filter((result) => result !== null);
    if (results.length === 0) {
      throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "The map search did not answer — its server is busy. Try again in a minute." });
    }
    const source: Source | null = results.some((result) => result.source === "google") ? "google" : "osm";
    const ours = await ctx.db.property.findMany({ select: { id: true, name: true, address: true, latitude: true, longitude: true } });
    const seen = new Set<string>();
    const found = results
      .flatMap((result) => result.found)
      .filter((place) => !seen.has(place.key) && seen.add(place.key))
      // Not one we have: not the same name or address, and not on the very same spot.
      .filter((place) => !knownAlready(place, ours))
      .map((place) => ({ ...place, ...fit({ type: place.type, latitude: place.latitude, longitude: place.longitude, categories: [], stated: place.rooms }, targets, wanted) }))
      .filter((place) => place.km !== null && place.km <= input.radiusKm)
      .sort((a, b) => (a.km ?? 99) - (b.km ?? 99) || (b.rating ?? 0) - (a.rating ?? 0))
      .slice(0, 100);
    return { source, found };
  }),

  /** A place found on the map, added to our properties — and to the request's event, when it has one. */
  /**
   * Ask a property near the client's places for a rate (doc §4.11, 2026-10-18):
   * a get rate task for the accommodation manager, with the dates and rooms.
   */
  getRate: protectedProcedure.input(z.object({ salesRequestId: z.string(), propertyId: z.string(), locationId: z.string().nullish() })).mutation(async ({ ctx, input }) => {
    const task = await ctx.db.$transaction(async (tx) => {
      const request = await tx.salesRequest.findUniqueOrThrow({ where: { id: input.salesRequestId }, select: { eventId: true } });
      if (!request.eventId) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose the event under Details first — a rate is for an event." });
      return ensureGetRateTask(tx, { ...input, actorId: ctx.session.user.id });
    });
    await deliverImmediate(ctx.db);
    return { taskId: task.id };
  }),

  addFound: protectedProcedure
    .input(z.object({ salesRequestId: z.string(), locationId: z.string().nullish(), place: foundPlaceInput }))
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.db.$transaction(async (tx) => {
        const request = await tx.salesRequest.findUniqueOrThrow({
          where: { id: input.salesRequestId },
          select: { eventId: true, event: { select: { name: true } }, client: { select: { name: true } } },
        });
        const made = await createFoundProperty(tx, {
          place: input.place,
          eventId: request.eventId,
          salesRequestId: input.salesRequestId,
          salesLocationId: input.locationId ?? null,
          foundWhile: `while sourcing for ${request.client.name}`,
          actorId: ctx.session.user.id,
        });
        return { ...made, eventName: request.event?.name ?? null };
      });
      await deliverImmediate(ctx.db);
      return result;
    }),

  /** Searching an address, for a client on their needs link only — no link, no search. */
  needsPlaceSearch: publicProcedure
    .input(z.object({ token: z.string().min(20).max(100), query: z.string().trim().min(3).max(200), sessionToken: z.string().max(100) }))
    .query(async ({ ctx, input }) => {
      await needsLinkInUse(ctx.db, input.token);
      return searchPlaces(input.query, input.sessionToken);
    }),

  needsPlaceDetails: publicProcedure
    .input(z.object({ token: z.string().min(20).max(100), placeId: z.string().min(1).max(300), sessionToken: z.string().max(100) }))
    .mutation(async ({ ctx, input }) => {
      await needsLinkInUse(ctx.db, input.token);
      return placeDetails(input.placeId, input.sessionToken);
    }),

  needsGeocode: publicProcedure
    .input(z.object({ token: z.string().min(20).max(100), address: z.string().trim().min(3).max(500) }))
    .mutation(async ({ ctx, input }) => {
      await needsLinkInUse(ctx.db, input.token);
      return geocode([input.address]);
    }),

  /** The client sends their needs: they land on the request, which becomes a sales request, and its owner is told. */
  submitNeeds: publicProcedure
    .input(detailsInput.extend({ token: z.string().min(20).max(100) }))
    .mutation(async ({ ctx, input }) => {
      const { token, ...details } = input;
      await ctx.db.$transaction(async (tx) => {
        const request = await tx.salesRequest.findUnique({ where: { needsToken: token }, select: { id: true, ownerId: true, client: { select: { name: true } } } });
        if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "This link is not in use any more." });
        if (details.locations.every((location) => location.lines.length === 0)) throw new TRPCError({ code: "BAD_REQUEST", message: "Please say how many rooms you need." });
        await saveDetails(tx, request.id, details, { id: null, summary: "Needs sent by the client, through the link" });
        await tx.salesRequest.update({ where: { id: request.id }, data: { needsSubmittedAt: new Date() } });
        await notify(tx, {
          to: await requestManagers(tx, request.id),
          actorId: null,
          kind: "SALES_NEEDS_SENT",
          title: `${request.client.name} told us their needs`,
          body: details.locations
            .flatMap((location) => [
              ...(details.locations.length > 1 || location.name.trim() ? [`${location.name.trim() || "Another location"}:`] : []),
              ...location.lines.map((line) =>
                [`${line.rooms} ${line.roomType || "rooms"}`, line.checkIn && line.checkOut ? `${line.checkIn} – ${line.checkOut}` : null].filter(Boolean).join(" · "),
              ),
            ])
            .join("\n"),
          link: `/sales/${request.id}`,
        });
      });
      await deliverImmediate(ctx.db);
      return { ok: true };
    }),
});

/**
 * A quotation as a candidate's rooms and price (doc §4.11): the rooms it is
 * for — as the hotel put it, else the most quoted for any one stay — at its
 * lowest rate.
 */
function quotedAs(quote: { rooms: number | null; currency: string; lines: { checkIn: Date; checkOut: Date; rooms: number; rateCents: number }[] }) {
  const perStay = new Map<string, number>();
  for (const line of quote.lines) {
    const key = `${line.checkIn.getTime()}-${line.checkOut.getTime()}`;
    perStay.set(key, (perStay.get(key) ?? 0) + line.rooms);
  }
  const rooms = quote.rooms ?? Math.max(0, ...perStay.values());
  const lowest = quote.lines.length ? Math.min(...quote.lines.map((line) => line.rateCents)) : null;
  return [{ unitCount: rooms, bedrooms: null, priceCents: lowest, currency: quote.currency }];
}
