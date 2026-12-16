import { isRunOfHouse } from "~/lib/room-kind";
import { TRPCError } from "@trpc/server";

import type { Prisma, PrismaClient } from "generated/prisma";

import { dayKey, eachNight } from "~/lib/dates";
import { formatRange } from "~/lib/format";
import { changeCount, guestName, isNamed, leftEmptyNights, listChanges, roomingExtraFields, roomingUrgency, sharesOneBed, stayChanges, urgencyOrder, type Guest, type RoomingUrgency, type StayEndReason, type StaySnapshot, type SubmittedStay, arrivalOf, hasTravel, tidyTravel, travelFields } from "~/lib/rooming";
import { logAudit } from "~/server/audit";
import { HOTEL_CONTACT } from "~/server/hotel-contact";
import { notify, requestManagers } from "~/server/notify";

export { guestName, type Guest };

/**
 * The rooming list (doc §6.9, the owner 2026-11-23): a *fixed* list made from
 * what the client bought — every room sold to them at the event, with the
 * dates it is theirs — into which they put their people. A room can be used in
 * turns (several stays, one after another) and shared (several guests in one
 * stay). Nights asked for beyond the booking are an extension request: the
 * stay is kept, those nights flagged, and acquisitions gets a task to get them.
 */

type Db = PrismaClient | Prisma.TransactionClient;

const DAY = 864e5;

export function guestsOf(json: unknown): Guest[] {
  if (!Array.isArray(json)) return [];
  return json
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => {
      const guest: Guest = { firstName: String(item.firstName ?? "").trim(), lastName: String(item.lastName ?? "").trim() };
      for (const field of [...roomingExtraFields, ...travelFields]) {
        const value = typeof item[field.key] === "string" ? (item[field.key] as string).trim() : "";
        if (value) guest[field.key] = value;
      }
      return guest;
    })
    .filter((guest) => guest.firstName || guest.lastName);
}

/** Consecutive nights as stays: [first night, check-out). */
export function runs(dates: Date[]) {
  const sorted = [...dates].sort((a, b) => a.getTime() - b.getTime());
  const out: { checkIn: Date; checkOut: Date }[] = [];
  for (const date of sorted) {
    const last = out.at(-1);
    if (last && last.checkOut.getTime() === date.getTime()) last.checkOut = new Date(date.getTime() + DAY);
    else out.push({ checkIn: date, checkOut: new Date(date.getTime() + DAY) });
  }
  return out;
}

/** The request, with the client and event the list is for. */
async function requestOf(db: Db, salesRequestId: string) {
  const request = await db.salesRequest.findUnique({
    where: { id: salesRequestId },
    select: {
      id: true,
      clientId: true,
      eventId: true,
      ownerId: true,
      roomingToken: true,
      roomingLinkMadeAt: true,
      roomingFields: true,
      client: { select: { name: true } },
      event: { select: { id: true, name: true, startDate: true, endDate: true } },
    },
  });
  if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "That sales request is not there any more." });
  return request;
}

/**
 * A client's rooming list at an event is one list, whichever of their sales
 * requests it is opened from (doc §6.9): an addendum's link shows the same
 * guests, so nobody is entered twice.
 */
const scopeOf = (request: { clientId: string; eventId: string | null }) => ({ salesRequest: { clientId: request.clientId, eventId: request.eventId } });

export const snapshotOf = (stay: { id: string; slotId: string; checkIn: Date; checkOut: Date; guests: unknown; notes: string | null; endReason?: string | null; hotelNote?: string | null }): StaySnapshot => ({
  stayId: stay.id,
  slotId: stay.slotId,
  checkIn: dayKey(stay.checkIn),
  checkOut: dayKey(stay.checkOut),
  guests: guestsOf(stay.guests),
  notes: stay.notes,
  endReason: stay.endReason ?? null,
  hotelNote: stay.hotelNote ?? null,
});

export const snapshotsOf = (json: unknown) => (Array.isArray(json) ? (json as StaySnapshot[]).map((stay) => ({ ...stay, guests: guestsOf(stay.guests) })) : []);

/**
 * The whole list: per property, each room the client bought, its booked
 * dates and its stays — for the team, also those taken out since the last
 * version sent — with what changed since that version, and any nights a stay
 * asks for beyond the booking.
 */
export async function roomingList(db: Db, salesRequestId: string, options: { forClient: boolean; propertyId?: string }) {
  const request = await requestOf(db, salesRequestId);
  if (!request.event) return { request, properties: [] as Awaited<ReturnType<typeof roomingFor>> };
  return { request, properties: await roomingFor(db, { clientId: request.clientId, eventId: request.event.id }, options) };
}

/** One client's list at an event — every property, or one. */
export async function roomingFor(db: Db, scope: { clientId: string; eventId: string }, { forClient, propertyId }: { forClient: boolean; propertyId?: string }) {
  const request = { clientId: scope.clientId, event: { id: scope.eventId } };
  const [nights, stays, versions, deadlines, parkingNights, otherNights] = await Promise.all([
    db.roomNight.findMany({
      // Rooms only: parking spaces sold to the client are nobody's room (doc §3.9).
      where: { eventId: request.event.id, clientId: request.clientId, salesState: "SOLD", slot: { category: { kind: "ROOM", ...(propertyId && { propertyId }) } } },
      select: {
        slotId: true,
        date: true,
        // The notes on the stock sheet (Ami, 2026-12-11: "no memo has reflected to the ops") — the team's only.
        acquisitionNotes: !forClient,
        salesNotes: !forClient,
        slot: {
          select: {
            slotNumber: true,
            unitNumber: true,
            actualRoomType: true,
            category: { select: { id: true, name: true, capacity: true, bedConfiguration: true, bedrooms: true, sortOrder: true, property: { select: { id: true, name: true, type: true, checkInTime: true, checkOutTime: true } } } },
          },
        },
      },
    }),
    db.roomingStay.findMany({
      where: { salesRequest: { clientId: scope.clientId, eventId: scope.eventId } },
      orderBy: [{ checkIn: "asc" }, { createdAt: "asc" }],
      include: { changedBy: { select: { name: true, email: true } } },
    }),
    db.roomingVersion.findMany({ where: { eventId: scope.eventId, ...(propertyId && { propertyId }) }, orderBy: { number: "desc" }, include: { sentBy: { select: { name: true, email: true } } } }),
    // Each hotel's rooming-list deadline: when a name still "to be confirmed" is due (2026-12-10).
    db.scoutingEntry.findMany({ where: { eventId: scope.eventId, roomingListDeadline: { not: null } }, select: { propertyId: true, roomingListDeadline: true } }),
    // The parking spaces sold to the client, night by night — checked against the cars on the list (2026-12-10).
    db.roomNight.findMany({
      where: { eventId: scope.eventId, clientId: scope.clientId, salesState: "SOLD", slot: { category: { kind: "PARKING", ...(propertyId && { propertyId }) } } },
      select: { date: true, slot: { select: { category: { select: { propertyId: true } } } } },
    }),
    // Meeting rooms sold to the client: no guests, shown beside the list (Ami, 2026-12-11).
    db.roomNight.findMany({
      where: { eventId: scope.eventId, clientId: scope.clientId, salesState: "SOLD", slot: { category: { kind: "MEETING_ROOM", ...(propertyId && { propertyId }) } } },
      select: { slotId: true, date: true, slot: { select: { category: { select: { name: true, sortOrder: true, property: { select: { id: true, name: true, type: true, checkInTime: true, checkOutTime: true } } } } } } },
    }),
  ]);
  const dueAt = new Map(deadlines.map((entry) => [entry.propertyId, dayKey(entry.roomingListDeadline!)]));

  type Room = {
    slotId: string;
    slotNumber: number;
    unitNumber: string | null;
    category: string;
    /** Run of house (Ami, 2026-12-11): the type the hotel actually gave the room, once known. */
    runOfHouse: boolean;
    actualRoomType: string | null;
    /** The room type's place on the stock sheet — the list keeps the sheet's order (Ami, 2026-12-11). */
    sortOrder: number;
    /** The stock sheet's notes on the nights sold, each once — the team's only. */
    memos: { side: "supplier" | "client"; text: string }[];
    capacity: number;
    /** A couple's bed (a King): one name, and a partner if there is one — not "sharing with". */
    oneBed: boolean;
    booked: { checkIn: string; checkOut: string }[];
    nights: number;
    named: number;
    /** Nights left empty on purpose — after an early check-out, or between guests: done, not to name. */
    leftEmpty: number;
    /** The hotel's rooming-list deadline: when names still "to be confirmed" are due (the client is asked 3 days before). */
    namesDue: string | null;
    stays: {
      id: string;
      checkIn: string;
      checkOut: string;
      guests: Guest[];
      endReason: string | null;
      notes: string | null;
      hotelNote: string | null;
      removed: boolean;
      /** New, changed or taken out since the last version sent — and how. */
      sinceSent: "new" | "changed" | "removed" | null;
      changes: string[];
      changedBy: string | null;
      /** Nights asked for beyond the booking, not yet sold to the client. */
      extra: { checkIn: string; checkOut: string }[];
      extraNights: number;
    }[];
  };
  type Entry = { room: Room; dates: Date[]; propertyId: string; propertyName: string; propertyType: string; times: string | null };
  const timesOf = (property: { checkInTime: string | null; checkOutTime: string | null }) =>
    [property.checkInTime && `check-in from ${property.checkInTime}`, property.checkOutTime && `check-out by ${property.checkOutTime}`].filter(Boolean).join(", ") || null;
  const bySlot = new Map<string, Entry>();
  for (const night of nights) {
    let entry = bySlot.get(night.slotId);
    if (!entry) {
      const property = night.slot.category.property;
      entry = {
        room: {
          slotId: night.slotId,
          slotNumber: night.slot.slotNumber,
          unitNumber: night.slot.unitNumber,
          category: night.slot.category.name,
          runOfHouse: isRunOfHouse(night.slot.category.name),
          actualRoomType: night.slot.actualRoomType,
          sortOrder: night.slot.category.sortOrder,
          memos: [],
          capacity: night.slot.category.capacity,
          oneBed: sharesOneBed({ category: night.slot.category.name, bedConfiguration: night.slot.category.bedConfiguration, capacity: night.slot.category.capacity, bedrooms: night.slot.category.bedrooms }),
          booked: [],
          nights: 0,
          named: 0,
          leftEmpty: 0,
          namesDue: dueAt.get(property.id) ?? null,
          stays: [],
        },
        dates: [],
        propertyId: property.id,
        propertyName: property.name,
        propertyType: property.type,
        times: timesOf(property),
      };
      bySlot.set(night.slotId, entry);
    }
    entry.dates.push(night.date);
    for (const [side, text] of [["supplier", night.acquisitionNotes], ["client", night.salesNotes]] as const) {
      const note = text?.trim();
      if (note && !entry.room.memos.some((memo) => memo.side === side && memo.text === note)) entry.room.memos.push({ side, text: note });
    }
  }

  const latest = new Map<string, (typeof versions)[number]>();
  for (const version of versions) if (!latest.has(version.propertyId)) latest.set(version.propertyId, version);
  const labelOf = (slotId: string) => {
    const room = bySlot.get(slotId)?.room;
    return room ? `${room.category} ${room.unitNumber ? `No. ${room.unitNumber}` : `room ${room.slotNumber}`}` : "another room";
  };

  for (const entry of bySlot.values()) {
    entry.room.booked = runs(entry.dates).map((run) => ({ checkIn: dayKey(run.checkIn), checkOut: dayKey(run.checkOut) }));
    entry.room.nights = entry.dates.length;
    const sold = new Set(entry.dates.map((date) => dayKey(date)));
    const covered = new Set<string>();
    const version = latest.get(entry.propertyId);
    const sent = new Map(snapshotsOf(version?.stays).map((stay) => [stay.stayId, stay]));
    for (const stay of stays.filter((one) => one.slotId === entry.room.slotId)) {
      const was = sent.get(stay.id);
      if (stay.removedAt) {
        // Taken out: shown to the team only while the property still has it from the last version.
        if (forClient || !was) continue;
      }
      const extraNights: Date[] = [];
      // "TBC" or "Empty" names nobody: its nights stay not named (the owner, 2026-12-09).
      const someone = guestsOf(stay.guests).some(isNamed);
      if (!stay.removedAt) {
        for (const night of eachNight(stay.checkIn, stay.checkOut)) {
          if (sold.has(dayKey(night))) {
            if (someone) covered.add(dayKey(night));
          }
          else extraNights.push(night);
        }
      }
      const now = snapshotOf(stay);
      const changes = version && was && !stay.removedAt ? stayChanges(was, now, labelOf, { hotel: true }) : [];
      entry.room.stays.push({
        id: stay.id,
        checkIn: now.checkIn,
        checkOut: now.checkOut,
        guests: now.guests,
        endReason: stay.endReason,
        notes: stay.notes,
        hotelNote: forClient ? null : stay.hotelNote,
        removed: Boolean(stay.removedAt),
        // What the hotel has is ours to know, not the client's.
        sinceSent: forClient || !version ? null : stay.removedAt ? "removed" : !was ? "new" : changes.length ? "changed" : null,
        changes: forClient ? [] : changes,
        changedBy: forClient ? null : stay.changedBy ? (stay.changedBy.name ?? stay.changedBy.email) : "the client",
        extra: runs(extraNights).map((run) => ({ checkIn: dayKey(run.checkIn), checkOut: dayKey(run.checkOut) })),
        extraNights: extraNights.length,
      });
    }
    entry.room.named = covered.size;
    entry.room.leftEmpty = [...leftEmptyNights(sold, entry.room.stays).keys()].filter((night) => !covered.has(night)).length;
  }

  type PropertyList = {
    id: string;
    name: string;
    type: string;
    times: string | null;
    /** The last version sent, if any — and every one, for downloading again. */
    sentAt: Date | null;
    sentBy: string | null;
    version: number | null;
    versions: { number: number; sentAt: Date; sentBy: string | null }[];
    rooms: Room[];
    /**
     * Parking (Ami, 2026-12-10): the spaces sold to the client here, the most cars on the list on
     * one night (guests with a car plate), and the nights with more cars than spaces. Empty when
     * neither is there.
     */
    parking: { spaces: number; cars: number; over: { night: string; cars: number; spaces: number }[] } | null;
    /** Meeting rooms sold to the client here — no guests, so beside the list (Ami, 2026-12-11). */
    meetingRooms: { name: string; booked: { checkIn: string; checkOut: string }[]; days: number }[];
    /** The property's room types, to pick a run-of-house room's actual type from — the team's only. */
    roomTypes: string[];
  };
  const properties = new Map<string, PropertyList>();
  const meetingBySlot = new Map<string, { name: string; sortOrder: number; dates: Date[]; property: { id: string; name: string; type: string; times: string | null } }>();
  for (const night of otherNights) {
    const category = night.slot.category;
    const entry = meetingBySlot.get(night.slotId) ?? { name: category.name, sortOrder: category.sortOrder, dates: [], property: { id: category.property.id, name: category.property.name, type: category.property.type, times: timesOf(category.property) } };
    entry.dates.push(night.date);
    meetingBySlot.set(night.slotId, entry);
  }
  const holders = [
    ...[...bySlot.values()].map((entry) => ({ id: entry.propertyId, name: entry.propertyName, type: entry.propertyType, times: entry.times, room: entry.room as Room | null })),
    ...[...meetingBySlot.values()].map((entry) => ({ ...entry.property, room: null as Room | null })),
  ];
  for (const entry of holders) {
    let property = properties.get(entry.id);
    if (!property) {
      const last = latest.get(entry.id);
      property = {
        id: entry.id,
        name: entry.name,
        type: entry.type,
        times: entry.times,
        sentAt: forClient ? null : (last?.sentAt ?? null),
        sentBy: forClient || !last?.sentBy ? null : (last.sentBy.name ?? last.sentBy.email),
        version: forClient ? null : (last?.number ?? null),
        versions: forClient
          ? []
          : versions.filter((one) => one.propertyId === entry.id).map((one) => ({ number: one.number, sentAt: one.sentAt, sentBy: one.sentBy ? (one.sentBy.name ?? one.sentBy.email) : null })),
        rooms: [],
        parking: null,
        meetingRooms: [],
        roomTypes: [],
      };
      properties.set(entry.id, property);
    }
    if (entry.room) property.rooms.push(entry.room);
  }
  for (const entry of [...meetingBySlot.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)))
    properties.get(entry.property.id)!.meetingRooms.push({ name: entry.name, booked: runs(entry.dates).map((run) => ({ checkIn: dayKey(run.checkIn), checkOut: dayKey(run.checkOut) })), days: entry.dates.length });
  for (const property of properties.values()) {
    const spaces = new Map<string, number>();
    for (const night of parkingNights) if (night.slot.category.propertyId === property.id) spaces.set(dayKey(night.date), (spaces.get(dayKey(night.date)) ?? 0) + 1);
    const cars = new Map<string, number>();
    for (const room of property.rooms)
      for (const stay of room.stays) {
        if (stay.removed) continue;
        const count = stay.guests.filter((guest) => guest.car?.trim()).length;
        if (!count) continue;
        for (const night of eachNight(new Date(`${stay.checkIn}T00:00:00Z`), new Date(`${stay.checkOut}T00:00:00Z`))) cars.set(dayKey(night), (cars.get(dayKey(night)) ?? 0) + count);
      }
    if (!spaces.size && !cars.size) continue;
    const over = [...cars]
      .filter(([night, count]) => count > (spaces.get(night) ?? 0))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([night, count]) => ({ night, cars: count, spaces: spaces.get(night) ?? 0 }));
    property.parking = { spaces: Math.max(0, ...spaces.values()), cars: Math.max(0, ...cars.values()), over };
  }
  const list = [...properties.values()].sort((a, b) => a.name.localeCompare(b.name));
  if (!forClient && list.some((property) => property.rooms.some((room) => room.runOfHouse))) {
    const types = await db.roomCategory.findMany({ where: { propertyId: { in: list.map((property) => property.id) }, kind: "ROOM" }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { propertyId: true, name: true } });
    for (const property of list) property.roomTypes = types.filter((type) => type.propertyId === property.id && !isRunOfHouse(type.name)).map((type) => type.name);
  }
  // The stock sheet's order (Ami, 2026-12-11): room type by room type as on the sheet, then our room number.
  for (const property of list) property.rooms.sort((a, b) => a.sortOrder - b.sortOrder || a.category.localeCompare(b.category) || a.slotNumber - b.slotNumber);
  return list;
}

export type StayInput = { id?: string; slotId: string; checkIn: Date; checkOut: Date; guests: Guest[]; endReason?: StayEndReason | null; notes: string; hotelNote?: string; parking?: boolean };

/** Each guest as kept: the name, their arrival (always asked), and the extra details this list asks for. */
function cleanGuests(guests: Guest[], fields: string[]) {
  return guests
    .map((guest) => {
      const clean: Guest = { firstName: guest.firstName.trim(), lastName: guest.lastName.trim() };
      for (const field of roomingExtraFields) {
        const value = guest[field.key]?.trim();
        if (value && fields.includes(field.key)) clean[field.key] = value.slice(0, 200);
      }
      for (const field of travelFields) {
        const value = guest[field.key] ? tidyTravel(field.key, guest[field.key]!) : "";
        if (value) clean[field.key] = value.slice(0, field.max);
      }
      return clean;
    })
    .filter((guest) => guest.firstName || guest.lastName);
}

/**
 * Add or change a stay, by the team (actorId) or the client (null). Its dates
 * may reach beyond the booking — next to or overlapping it, in a room nobody
 * else holds then: those nights become an extension request.
 */
export async function saveStay(tx: Prisma.TransactionClient, salesRequestId: string, input: StayInput, actorId: string | null) {
  const request = await requestOf(tx, salesRequestId);
  if (!request.event) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose the event first." });
  const guests = cleanGuests(input.guests, request.roomingFields);
  if (!guests.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Give at least one guest's name." });
  if (input.checkOut <= input.checkIn) throw new TRPCError({ code: "BAD_REQUEST", message: "Check-out must be after check-in; check-out day is never a night." });

  const slot = await tx.roomSlot.findUnique({ where: { id: input.slotId }, select: { slotNumber: true, unitNumber: true, category: { select: { name: true, capacity: true, property: { select: { id: true, name: true } } } } } });
  if (!slot) throw new TRPCError({ code: "NOT_FOUND", message: "That room is not there any more." });
  const sold = await tx.roomNight.findMany({ where: { eventId: request.event.id, clientId: request.clientId, salesState: "SOLD", slotId: input.slotId }, select: { date: true } });
  if (!sold.length) throw new TRPCError({ code: "BAD_REQUEST", message: "That room is not one of yours at this event." });
  const soldDays = new Set(sold.map((night) => dayKey(night.date)));
  const booked = runs(sold.map((night) => night.date));
  const bookedText = booked.map((run) => formatRange(run.checkIn, run.checkOut)).join(", ");
  const extra = eachNight(input.checkIn, input.checkOut).filter((night) => !soldDays.has(dayKey(night)));
  if (extra.length) {
    // More nights in this room: only around its booking, not a stay of its own somewhere else.
    if (!booked.some((run) => input.checkIn <= run.checkOut && input.checkOut >= run.checkIn)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Those dates do not touch your booking for this room (${bookedText}). Extra nights can be asked for just before or after it; for other dates, please ask your We Lodge contact.`,
      });
    }
    const held = await tx.roomNight.findFirst({
      where: { slotId: input.slotId, eventId: request.event.id, date: { in: extra }, salesState: { in: ["SOLD", "BLOCKED"] }, clientId: { not: request.clientId } },
      select: { date: true },
    });
    if (held) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `This room is taken by another booking on ${formatRange(held.date, new Date(held.date.getTime() + DAY))}. Choose another room for those nights, or ask your We Lodge contact.`,
      });
    }
  }
  if (guests.length > slot.category.capacity) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `This room sleeps ${slot.category.capacity}. Put the others in another room.` });
  }
  const clash = await tx.roomingStay.findFirst({
    where: { ...scopeOf(request), slotId: input.slotId, removedAt: null, id: input.id ? { not: input.id } : undefined, checkIn: { lt: input.checkOut }, checkOut: { gt: input.checkIn } },
    select: { checkIn: true, checkOut: true, guests: true },
  });
  if (clash) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `This room already has ${guestsOf(clash.guests).map(guestName).join(", ") || "guests"} from ${formatRange(clash.checkIn, clash.checkOut)}. Guests sharing go in that stay; otherwise choose other dates or another room.`,
    });
  }

  const before = input.id ? await tx.roomingStay.findFirst({ where: { id: input.id, ...scopeOf(request), removedAt: null } }) : null;
  if (input.id && !before) throw new TRPCError({ code: "NOT_FOUND", message: "That stay is not there any more." });
  const sameExtra = before && before.checkIn.getTime() === input.checkIn.getTime() && before.checkOut.getTime() === input.checkOut.getTime() && before.slotId === input.slotId;
  const data = {
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    guests,
    ...(input.endReason !== undefined && { endReason: input.endReason }),
    notes: input.notes.trim() || null,
    ...(input.hotelNote !== undefined && { hotelNote: input.hotelNote.trim() || null }),
    ...(input.parking !== undefined && { parking: input.parking }),
    changedById: actorId,
    extraAskedAt: extra.length ? (sameExtra && before?.extraAskedAt ? before.extraAskedAt : new Date()) : null,
  };
  const stay = before ? await tx.roomingStay.update({ where: { id: before.id }, data: { ...data, slotId: input.slotId } }) : await tx.roomingStay.create({ data: { ...data, salesRequestId, slotId: input.slotId } });
  const room = `${slot.category.property.name}, ${slot.category.name} ${slot.unitNumber ? slot.unitNumber : `room ${slot.slotNumber}`}`;
  await logAudit(tx, {
    actorId,
    entity: "SalesRequest",
    entityId: salesRequestId,
    summary: `Rooming list: ${guests.map(guestName).join(", ")} ${before ? "changed" : "added"}${actorId ? "" : " by the client"}${extra.length ? ` — asks for ${extra.length} extra night${extra.length === 1 ? "" : "s"}` : ""}`,
    changes: `${room}, ${formatRange(input.checkIn, input.checkOut)}`,
  });
  // The extension task follows what is asked for — made, updated or closed.
  if (extra.length || before?.extraAskedAt) await syncExtensionTask(tx, salesRequestId, slot.category.property.id, actorId);
  if (before && before.slotId !== input.slotId && before.extraAskedAt) {
    const from = await tx.roomSlot.findUnique({ where: { id: before.slotId }, select: { category: { select: { propertyId: true } } } });
    if (from && from.category.propertyId !== slot.category.property.id) await syncExtensionTask(tx, salesRequestId, from.category.propertyId, actorId);
  }
  return stay;
}

export async function removeStay(tx: Prisma.TransactionClient, salesRequestId: string, stayId: string, actorId: string | null) {
  const request = await requestOf(tx, salesRequestId);
  const stay = await tx.roomingStay.findFirst({ where: { id: stayId, ...scopeOf(request), removedAt: null }, include: { slot: { select: { category: { select: { propertyId: true } } } } } });
  if (!stay) throw new TRPCError({ code: "NOT_FOUND", message: "That stay is not there any more." });
  await tx.roomingStay.update({ where: { id: stayId }, data: { removedAt: new Date(), changedById: actorId, extraAskedAt: null } });
  await logAudit(tx, {
    actorId,
    entity: "SalesRequest",
    entityId: salesRequestId,
    summary: `Rooming list: ${guestsOf(stay.guests).map(guestName).join(", ") || "a stay"} taken out${actorId ? "" : " by the client"}`,
    changes: formatRange(stay.checkIn, stay.checkOut),
  });
  if (stay.extraAskedAt) await syncExtensionTask(tx, salesRequestId, stay.slot.category.propertyId, actorId);
}

/**
 * A property's master rooming list as sent now (doc §6.9): the next version,
 * with every client's stays there at the event.
 */
export async function markSent(tx: Prisma.TransactionClient, eventId: string, propertyId: string, actorId: string, email?: { to: string; message: string }) {
  const stays = await tx.roomingStay.findMany({
    where: { removedAt: null, salesRequest: { eventId }, slot: { category: { propertyId } } },
    include: { salesRequest: { select: { clientId: true, client: { select: { name: true } } } } },
    orderBy: [{ checkIn: "asc" }],
  });
  const last = await tx.roomingVersion.findFirst({ where: { eventId, propertyId }, orderBy: { number: "desc" }, select: { number: true } });
  const number = (last?.number ?? 0) + 1;
  await tx.roomingVersion.create({
    data: { eventId, propertyId, number, stays: stays.map((stay) => ({ ...snapshotOf(stay), clientId: stay.salesRequest.clientId, client: stay.salesRequest.client.name })), sentById: actorId, sentTo: email?.to ?? null, message: email?.message ?? null },
  });
  await logAudit(tx, { actorId, entity: "Property", entityId: propertyId, summary: `Master rooming list V${number} ${email ? `emailed to ${email.to}` : "sent to the property"}`, changes: `${stays.length} stay${stays.length === 1 ? "" : "s"}, ${new Set(stays.map((stay) => stay.salesRequest.clientId)).size} client(s)` });
  return number;
}

// --- Extension requests (doc §6.9, the owner 2026-11-23) ---------------------------

export const EXTENSION = "Extra nights";

/** The extra nights still asked for at a property, per stay, in words. */
async function askedAt(tx: Prisma.TransactionClient, salesRequestId: string, propertyId: string) {
  const request = await requestOf(tx, salesRequestId);
  if (!request.event) return [];
  const stays = await tx.roomingStay.findMany({
    where: { ...scopeOf(request), removedAt: null, extraAskedAt: { not: null }, slot: { category: { propertyId } } },
    include: { slot: { select: { slotNumber: true, unitNumber: true, category: { select: { name: true } } } } },
    orderBy: { checkIn: "asc" },
  });
  const out: { stayId: string; slotId: string; line: string; nights: number; from: Date; to: Date; room: string; guests: string }[] = [];
  for (const stay of stays) {
    const sold = await tx.roomNight.findMany({ where: { slotId: stay.slotId, eventId: request.event.id, clientId: request.clientId, salesState: "SOLD", date: { gte: stay.checkIn, lt: stay.checkOut } }, select: { date: true } });
    const soldDays = new Set(sold.map((night) => dayKey(night.date)));
    const extra = eachNight(stay.checkIn, stay.checkOut).filter((night) => !soldDays.has(dayKey(night)));
    if (!extra.length) continue;
    const room = `${stay.slot.category.name} ${stay.slot.unitNumber ? `No. ${stay.slot.unitNumber}` : `room ${stay.slot.slotNumber}`}`;
    const spans = runs(extra);
    out.push({
      stayId: stay.id,
      slotId: stay.slotId,
      nights: extra.length,
      from: spans[0]!.checkIn,
      to: spans.at(-1)!.checkOut,
      room,
      guests: guestsOf(stay.guests).filter(isNamed).map(guestName).join(", "),
      line: `• ${room} — ${runs(extra).map((run) => formatRange(run.checkIn, run.checkOut)).join(", ")} (${extra.length} night${extra.length === 1 ? "" : "s"}) for ${guestsOf(stay.guests).map(guestName).join(", ")}`,
    });
  }
  return out;
}

export const EXTRA_NIGHT = "Extra night";

/**
 * Each stay asking for nights beyond its booking is an **Extra night** request on Operations'
 * Additional requests (the team, 2026-12-16: "once we get that request from clients, it can
 * automatically go to the additional request tab"): made when first asked, its dates kept up to
 * date, and closed — done once the nights are booked, declined once nothing is asked any more.
 */
async function syncExtraNightRequests(
  tx: Prisma.TransactionClient,
  scope: { eventId: string; clientId: string; clientName: string },
  propertyId: string,
  asked: Awaited<ReturnType<typeof askedAt>>,
  actorId: string | null,
  settled: boolean,
) {
  const open = await tx.opsCase.findMany({
    where: { eventId: scope.eventId, kind: "REQUEST", requestType: EXTRA_NIGHT, clientId: scope.clientId, propertyId, stayId: { not: null }, status: { in: ["OPEN", "IN_PROGRESS"] } },
    select: { id: true, stayId: true, title: true, fromDate: true, toDate: true },
  });
  for (const one of asked) {
    const title = `${one.nights} night${one.nights === 1 ? "" : "s"} beyond the booking${one.guests ? ` for ${one.guests}` : ""}`;
    const details = `${scope.clientName} asks on their rooming list for ${one.room} — ${formatRange(one.from, one.to)}. Confirm with the hotel and with the client: once both are ticked, the nights are bought and sold to the client at the booking's rates.`;
    const mine = open.find((existing) => existing.stayId === one.stayId);
    if (mine) {
      if (mine.title !== title || dayKey(mine.fromDate!) !== dayKey(one.from) || dayKey(mine.toDate!) !== dayKey(one.to))
        await tx.opsCase.update({ where: { id: mine.id }, data: { title, details, fromDate: one.from, toDate: one.to } });
      continue;
    }
    await tx.opsCase.create({
      data: {
        kind: "REQUEST",
        eventId: scope.eventId,
        propertyId,
        slotId: one.slotId,
        stayId: one.stayId,
        clientId: scope.clientId,
        requestType: EXTRA_NIGHT,
        title,
        details,
        fromDate: one.from,
        toDate: one.to,
        reportedBy: "Their rooming list",
        createdById: actorId,
      },
    });
  }
  for (const gone of open.filter((existing) => !asked.some((one) => one.stayId === existing.stayId))) {
    const status = settled ? ("DONE" as const) : ("DECLINED" as const);
    await tx.opsCase.update({ where: { id: gone.id }, data: { status, closedAt: new Date() } });
    await tx.opsCaseNote.create({ data: { caseId: gone.id, status, byId: actorId, text: settled ? "The nights are booked for the client." : "Nothing is asked for any more — the stay was changed or taken out." } });
  }
}

/**
 * The extension task at a property (one open per request and property): made
 * when extra nights are first asked for, its list kept up to date, and closed
 * — the account manager told — once nothing is asked for any more.
 */
export async function syncExtensionTask(tx: Prisma.TransactionClient, salesRequestId: string, propertyId: string, actorId: string | null, settled = false) {
  const request = await requestOf(tx, salesRequestId);
  if (!request.event) return;
  const asked = await askedAt(tx, salesRequestId, propertyId);
  await syncExtraNightRequests(tx, { eventId: request.event.id, clientId: request.clientId, clientName: request.client.name }, propertyId, asked, actorId, settled);
  // One open task per client, event and property — whichever of their requests asked.
  const open = await tx.task.findFirst({ where: { clientId: request.clientId, eventId: request.event.id, propertyId, status: { not: "DONE" }, type: { name: EXTENSION } }, select: { id: true, details: true, assignees: { select: { id: true } } } });
  const property = await tx.property.findUniqueOrThrow({ where: { id: propertyId }, select: { name: true } });
  const details = (lines: string[]) =>
    [`${request.client.name} asks for nights beyond their booking at ${property.name}:`, ...lines, "", "Get these nights from the property and sell them to the client — the rooming list then shows them as booked, and this task closes on its own."].join("\n");

  if (!asked.length) {
    if (!open) return;
    await tx.task.update({ where: { id: open.id }, data: { status: "DONE", doneAt: new Date() } });
    await tx.taskComment.create({ data: { taskId: open.id, authorId: null, body: settled ? "All the extra nights are booked for the client." : "Nothing is asked for any more — the stays were changed or taken out." } });
    await logAudit(tx, { actorId, entity: "Task", entityId: open.id, summary: settled ? "Done — the extra nights are booked" : "Done — no extra nights asked for any more" });
    if (settled) {
      await notify(tx, {
        to: await requestManagers(tx, salesRequestId),
        actorId,
        kind: "TASK_STATUS",
        title: `Extra nights booked: ${property.name} for ${request.client.name}`,
        body: "Let the client know — their rooming list now shows them as booked.",
        link: `/sales/${salesRequestId}#rooming`,
        taskId: open.id,
      });
    }
    return;
  }

  const text = details(asked.map((one) => one.line));
  if (open) {
    if (open.details !== text) {
      await tx.task.update({ where: { id: open.id }, data: { details: text } });
      await tx.taskComment.create({ data: { taskId: open.id, authorId: actorId, body: `What is asked for changed:\n${asked.map((one) => one.line).join("\n")}` } });
    }
    return;
  }

  const type = (await tx.taskType.findFirst({ where: { name: { equals: EXTENSION, mode: "insensitive" } } })) ?? (await tx.taskType.create({ data: { name: EXTENSION } }));
  // Whoever has these rooms with the property, else whoever handled it, else the event's accommodation managers.
  const owners = await tx.roomNight.findMany({ where: { slotId: { in: asked.map((one) => one.slotId) }, eventId: request.event.id, acquisitionOwnerId: { not: null } }, select: { acquisitionOwnerId: true }, distinct: ["acquisitionOwnerId"] });
  let assignees = owners.map((one) => one.acquisitionOwnerId!).filter(Boolean);
  if (!assignees.length) {
    const contact = await tx.task.findFirst({ where: { propertyId, eventId: request.event.id, type: { name: HOTEL_CONTACT } }, orderBy: { createdAt: "desc" }, select: { assignees: { select: { id: true } } } });
    assignees = contact?.assignees.map((person) => person.id) ?? [];
  }
  if (!assignees.length) {
    const event = await tx.event.findUniqueOrThrow({ where: { id: request.event.id }, select: { accommodationManagers: { select: { id: true } } } });
    assignees = event.accommodationManagers.map((person) => person.id);
  }
  if (!assignees.length && request.ownerId) assignees = [request.ownerId];
  const task = await tx.task.create({
    data: {
      title: `Extra nights: ${property.name} for ${request.client.name} — ${request.event.name}`,
      details: text,
      status: "TODO",
      typeId: type.id,
      requestedById: request.ownerId ?? actorId,
      createdById: actorId,
      eventId: request.event.id,
      propertyId,
      clientId: request.clientId,
      salesRequestId,
      assignees: { connect: assignees.map((id) => ({ id })) },
    },
  });
  await logAudit(tx, { actorId, entity: "Task", entityId: task.id, summary: `Task added: ${task.title}`, changes: actorId ? "Made on its own from the rooming list" : "Made on its own when the client asked for extra nights on their rooming list" });
  await notify(tx, {
    to: assignees,
    actorId,
    kind: "TASK_ASSIGNED",
    title: `Extra nights asked for: ${property.name} for ${request.client.name}`,
    body: "The rooming list asks for nights beyond the booking. Get them from the property.",
    link: `/tasks/${task.id}`,
    taskId: task.id,
  });
}

/**
 * Nights were just sold to a client (doc §6.9): any extension of theirs at the
 * event that is now all booked is settled — its flag cleared, its task closed
 * and the account manager told.
 */
export async function settleExtensions(tx: Prisma.TransactionClient, eventId: string, clientId: string, actorId: string) {
  const stays = await tx.roomingStay.findMany({
    where: { removedAt: null, extraAskedAt: { not: null }, salesRequest: { eventId, clientId } },
    select: { id: true, salesRequestId: true, slotId: true, checkIn: true, checkOut: true, slot: { select: { category: { select: { propertyId: true } } } } },
  });
  const touched = new Set<string>();
  for (const stay of stays) {
    const sold = await tx.roomNight.count({ where: { slotId: stay.slotId, eventId, clientId, salesState: "SOLD", date: { gte: stay.checkIn, lt: stay.checkOut } } });
    if (sold < eachNight(stay.checkIn, stay.checkOut).length) continue;
    await tx.roomingStay.update({ where: { id: stay.id }, data: { extraAskedAt: null } });
    touched.add(`${stay.salesRequestId}|${stay.slot.category.propertyId}`);
  }
  for (const key of touched) {
    const [salesRequestId, propertyId] = key.split("|") as [string, string];
    await syncExtensionTask(tx, salesRequestId, propertyId, actorId, true);
  }
}

// --- Importing a client's own rooming list (doc §6.9, the owner 2026-11-23) -------

/** One stay as read from the client's sheet, after its columns were matched. */
export type ImportRow = {
  /** The sheet's row numbers it came from — for pointing at problems. */
  rows: number[];
  guests: Guest[];
  checkIn: string | null;
  checkOut: string | null;
  property: string | null;
  roomType: string | null;
  roomNumber: string | null;
  /** The sheet's own line for a room ("Apt #"): stays with the same one go in the same room where they can. */
  roomKey?: string | null;
  /** Whether the sheet has arrival columns (airport, flight, landing): without, each guest's arrival on the list is kept. */
  travel?: boolean;
  /** Undefined: the sheet has no such column, so what we have is kept. */
  notes?: string | null;
};

const norm = (text: string) => text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const alike = (a: string, b: string) => {
  const [x, y] = [norm(a), norm(b)];
  return Boolean(x && y) && (x === y || x.includes(y) || y.includes(x));
};
const personKey = (guest: Guest) => norm(guestName(guest));
const covers = (booked: { checkIn: string; checkOut: string }[], checkIn: string, checkOut: string) => booked.some((run) => run.checkIn <= checkIn && run.checkOut >= checkOut);
const overlaps = (a: { checkIn: string; checkOut: string }, b: { checkIn: string; checkOut: string }) => a.checkIn < b.checkOut && b.checkIn < a.checkOut;
const fmt = (from: string, to: string) => formatRange(new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`));

/**
 * What a client's sheet would do to the list — nothing is changed. Each stay
 * in the sheet is matched to a guest already on the list (by name) or placed
 * in a free room of the right property, type and number; what cannot be is a
 * problem, saying why (not booked, outside the booking, no room left, too many
 * for the room). Guests on the list but not in the sheet are listed too.
 */
export async function previewImport(db: Db, salesRequestId: string, sheet: ImportRow[]) {
  const { properties } = await roomingList(db, salesRequestId, { forClient: false });
  const rooms = properties.flatMap((property) => property.rooms.map((room) => ({ ...room, property: property.name })));
  const active = rooms.flatMap((room) => room.stays.filter((stay) => !stay.removed).map((stay) => ({ ...stay, slotId: room.slotId })));

  const matched: {
    rows: number[];
    guests: Guest[];
    action: "add" | "update" | "same";
    stayId: string | null;
    slotId: string;
    room: string;
    checkIn: string;
    checkOut: string;
    notes: string | null;
    changes: string[];
    warning: string | null;
  }[] = [];
  const problems: { rows: number[]; guests: string; message: string }[] = [];
  const usedStays = new Set<string>();
  // The room each of the sheet's room lines went into, so its later stays follow it.
  const lines = new Map<string, string>();
  // Who is in which room on which dates, as the sheet would leave it.
  const taken: { slotId: string; checkIn: string; checkOut: string; stayId: string | null }[] = active.map((stay) => ({ slotId: stay.slotId, checkIn: stay.checkIn, checkOut: stay.checkOut, stayId: stay.id }));
  const label = (room: (typeof rooms)[number]) => `${room.property} · ${room.category} ${room.unitNumber ? `No. ${room.unitNumber}` : `room ${room.slotNumber}`}`;

  for (const row of sheet) {
    let guests = row.guests.filter((guest) => guest.firstName || guest.lastName);
    const who = guests.map(guestName).join(", ") || "(no name)";
    if (!guests.length) {
      problems.push({ rows: row.rows, guests: who, message: "No guest name on this row." });
      continue;
    }
    const keys = new Set(guests.map(personKey));
    // The same person can stay twice (a room change, a second trip): their stay on the list is the one
    // these dates overlap — or, with no dates in the sheet, their only one.
    const theirs = active.filter((stay) => !usedStays.has(stay.id) && stay.guests.some((guest) => keys.has(personKey(guest))));
    const existing =
      row.checkIn && row.checkOut ? theirs.find((stay) => overlaps(stay, { checkIn: row.checkIn!, checkOut: row.checkOut! })) : theirs.length === 1 ? theirs[0] : undefined;

    let candidates = rooms;
    if (row.property) {
      const byProperty = candidates.filter((room) => alike(room.property, row.property!));
      if (!byProperty.length) {
        problems.push({ rows: row.rows, guests: who, message: `No rooms booked at "${row.property}". Booked: ${[...new Set(rooms.map((room) => room.property))].join(", ")}.` });
        continue;
      }
      candidates = byProperty;
    }
    if (row.roomType) {
      const byType = candidates.filter((room) => alike(room.category, row.roomType!));
      if (!byType.length) {
        problems.push({ rows: row.rows, guests: who, message: `No "${row.roomType}" booked${row.property ? ` at ${row.property}` : ""}. Booked: ${[...new Set(candidates.map((room) => room.category))].join(", ")}.` });
        continue;
      }
      candidates = byType;
    }
    let warning: string | null = null;
    if (row.roomNumber) {
      const byNumber = candidates.filter((room) => room.unitNumber && norm(room.unitNumber) === norm(row.roomNumber!));
      if (byNumber.length) candidates = byNumber;
      else warning = `Room number ${row.roomNumber} is not one we know yet — placed by room type.`;
    }

    // Dates: the sheet's, else what the guest has now, else the one stretch these rooms are booked for.
    let checkIn = row.checkIn ?? existing?.checkIn ?? null;
    let checkOut = row.checkOut ?? existing?.checkOut ?? null;
    if (!checkIn || !checkOut) {
      const stretches = [...new Set(candidates.flatMap((room) => room.booked.map((run) => `${run.checkIn}|${run.checkOut}`)))];
      if (stretches.length === 1) [checkIn, checkOut] = stretches[0]!.split("|") as [string, string];
      else {
        problems.push({ rows: row.rows, guests: who, message: "No dates on this row, and these rooms are booked for more than one stretch — add check-in and check-out." });
        continue;
      }
    }
    if (checkOut <= checkIn) {
      problems.push({ rows: row.rows, guests: who, message: `Check-out (${checkOut}) is not after check-in (${checkIn}).` });
      continue;
    }
    // Within the booking first; else next to or overlapping it — an extension request.
    const touches = (room: (typeof rooms)[number]) => room.booked.some((run) => checkIn <= run.checkOut && checkOut >= run.checkIn);
    const within = candidates.filter((room) => covers(room.booked, checkIn, checkOut));
    const inBooking = within.length ? within : candidates.filter(touches);
    if (!inBooking.length) {
      const booked = [...new Set(candidates.flatMap((room) => room.booked.map((run) => fmt(run.checkIn, run.checkOut))))].join(", ");
      problems.push({ rows: row.rows, guests: who, message: `${fmt(checkIn, checkOut)} is outside the booking and does not touch it — these rooms are booked ${booked}.` });
      continue;
    }
    if (!within.length) {
      const booked = [...new Set(inBooking.flatMap((room) => room.booked.map((run) => fmt(run.checkIn, run.checkOut))))].join(", ");
      warning = `Asks for nights beyond the booking (${booked}) — an extension request for acquisitions.`;
    }
    const fits = inBooking.filter((room) => room.capacity >= guests.length);
    if (!fits.length) {
      problems.push({ rows: row.rows, guests: who, message: `${guests.length} guests, but these rooms sleep ${Math.max(...inBooking.map((room) => room.capacity))}.` });
      continue;
    }
    const stay = { checkIn, checkOut };
    const free = (room: (typeof rooms)[number]) => !taken.some((other) => other.slotId === room.slotId && other.stayId !== (existing?.id ?? "-") && overlaps(other, stay));
    const sameLine = row.roomKey ? lines.get(row.roomKey) : undefined;
    const room =
      (existing && fits.find((one) => one.slotId === existing.slotId && free(one))) ?? (sameLine && fits.find((one) => one.slotId === sameLine && free(one))) ?? fits.find(free);
    if (!room) {
      problems.push({ rows: row.rows, guests: who, message: `No room left: all ${fits.length} matching room${fits.length === 1 ? " is" : "s are"} taken for ${fmt(checkIn, checkOut)}.` });
      continue;
    }

    // A sheet without arrival columns keeps each guest's arrival as the list has it.
    if (!row.travel && existing) {
      guests = guests.map((guest) => {
        const was = existing.guests.find((one) => personKey(one) === personKey(guest));
        if (!was || hasTravel(guest)) return guest;
        return { ...guest, ...Object.fromEntries(travelFields.filter((field) => was[field.key]).map((field) => [field.key, was[field.key]])) };
      });
    }
    const notes = row.notes === undefined ? (existing?.notes ?? null) : row.notes;
    const changes: string[] = [];
    if (existing) {
      usedStays.add(existing.id);
      const was = existing.guests.map(guestName).join(", ");
      if (norm(was) !== norm(who)) changes.push(`guests ${was} → ${who}`);
      if (existing.checkIn !== checkIn || existing.checkOut !== checkOut) changes.push(`dates ${fmt(existing.checkIn, existing.checkOut)} → ${fmt(checkIn, checkOut)}`);
      if (existing.slotId !== room.slotId) changes.push(`room → ${label(room)}`);
      const arriving = (list: Guest[]) => list.map((guest) => arrivalOf({ ...guest, flight: guest.flight && tidyTravel("flight", guest.flight) })).filter(Boolean).join("; ");
      if (arriving(existing.guests) !== arriving(guests)) changes.push(`arriving ${arriving(existing.guests) || "—"} → ${arriving(guests) || "—"}`);
      if ((existing.notes ?? "") !== (notes ?? "")) changes.push("notes");
      const index = taken.findIndex((other) => other.stayId === existing.id);
      if (index >= 0) taken.splice(index, 1);
    }
    taken.push({ slotId: room.slotId, checkIn, checkOut, stayId: existing?.id ?? null });
    if (row.roomKey && !lines.has(row.roomKey)) lines.set(row.roomKey, room.slotId);
    matched.push({ rows: row.rows, guests, action: existing ? (changes.length ? "update" : "same") : "add", stayId: existing?.id ?? null, slotId: room.slotId, room: label(room), checkIn, checkOut, notes, changes, warning });
  }

  const missing = active
    .filter((stay) => !usedStays.has(stay.id))
    .map((stay) => {
      const room = rooms.find((one) => one.slotId === stay.slotId)!;
      return { stayId: stay.id, guests: stay.guests.map(guestName).join(", "), room: label(room), dates: fmt(stay.checkIn, stay.checkOut) };
    });
  return { matched, problems, missing };
}

/** Make the sheet's changes: each stay added or changed on its own, so one refusal does not stop the rest. */
export async function applyImport(db: PrismaClient, salesRequestId: string, sheet: ImportRow[], removeMissing: boolean, actorId: string | null) {
  const first = await previewImport(db, salesRequestId, sheet);
  const failed: { guests: string; message: string }[] = [];
  let added = 0;
  let changed = 0;
  let removed = 0;
  if (removeMissing) {
    for (const stay of first.missing) {
      await db.$transaction((tx) => removeStay(tx, salesRequestId, stay.stayId, actorId));
      removed++;
    }
  }
  // The rooms those guests leave are free for the file's own (2026-12-02) — so read it again.
  const preview = removed ? await previewImport(db, salesRequestId, sheet) : first;
  for (const item of preview.matched.filter((one) => one.action !== "same")) {
    try {
      await db.$transaction((tx) =>
        saveStay(
          tx,
          salesRequestId,
          { id: item.stayId ?? undefined, slotId: item.slotId, checkIn: new Date(`${item.checkIn}T00:00:00Z`), checkOut: new Date(`${item.checkOut}T00:00:00Z`), guests: item.guests, notes: item.notes ?? "" },
          actorId,
        ),
      );
      if (item.action === "add") added++;
      else changed++;
    } catch (error) {
      failed.push({ guests: item.guests.map(guestName).join(", "), message: error instanceof Error ? error.message : "Could not be saved." });
    }
  }
  return { added, changed, removed, failed, problems: preview.problems.length };
}

// --- The master list per property (doc §6.9, the owner 2026-11-23) ------------------

/**
 * A property's master rooming list at an event: every client with rooms sold
 * there, each with their rooms and stays as on their own list, and the
 * property's versions — what the hotel gets.
 */
export async function masterList(db: Db, eventId: string, propertyId: string) {
  const [clients, versions, property] = await Promise.all([
    db.roomNight.findMany({ where: { eventId, salesState: "SOLD", clientId: { not: null }, slot: { category: { propertyId, kind: { in: ["ROOM", "MEETING_ROOM"] } } } }, select: { clientId: true }, distinct: ["clientId"] }),
    db.roomingVersion.findMany({ where: { eventId, propertyId }, orderBy: { number: "desc" }, include: { sentBy: { select: { name: true, email: true } } } }),
    db.property.findUniqueOrThrow({ where: { id: propertyId }, select: { id: true, name: true, checkInTime: true, checkOutTime: true } }),
  ]);
  const ids = clients.map((one) => one.clientId!).filter(Boolean);
  const [names, requests] = await Promise.all([
    db.client.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
    // The client's list is edited through one of their requests at the event — the latest.
    db.salesRequest.findMany({ where: { eventId, clientId: { in: ids } }, orderBy: { createdAt: "desc" }, select: { id: true, clientId: true, roomingFields: true } }),
  ]);
  const out = [];
  for (const clientId of ids) {
    const [list] = await roomingFor(db, { clientId, eventId }, { forClient: false, propertyId });
    out.push({
      clientId,
      client: names.find((one) => one.id === clientId)?.name ?? "A client",
      salesRequestId: requests.find((one) => one.clientId === clientId)?.id ?? null,
      fields: requests.find((one) => one.clientId === clientId)?.roomingFields ?? [],
      rooms: list?.rooms ?? [],
      parking: list?.parking ?? null,
      meetingRooms: list?.meetingRooms ?? [],
      roomTypes: list?.roomTypes ?? [],
    });
  }
  out.sort((a, b) => a.client.localeCompare(b.client));
  const last = versions[0];
  return {
    property: { id: property.id, name: property.name, times: [property.checkInTime && `check-in from ${property.checkInTime}`, property.checkOutTime && `check-out by ${property.checkOutTime}`].filter(Boolean).join(", ") || null },
    version: last?.number ?? null,
    sentAt: last?.sentAt ?? null,
    sentBy: last?.sentBy ? (last.sentBy.name ?? last.sentBy.email) : null,
    versions: versions.map((one) => ({ number: one.number, sentAt: one.sentAt, sentBy: one.sentBy ? (one.sentBy.name ?? one.sentBy.email) : null, sentTo: one.sentTo, message: one.message })),
    clients: out,
  };
}

// --- Submissions (doc §6.9, the owner 2026-11-24) ----------------------------------

/**
 * "They should actually have to click submit. And it should save as a
 * version. We need to be able to track changes." Typing on the list saves a
 * draft; Submit keeps the list as it stands as the client's next version,
 * stamped, and tells whoever looks after each of its properties — in the bell
 * and by email.
 */

const roomWords = (slot: { slotNumber: number; unitNumber: string | null; category: { name: string } }) =>
  `Room ${slot.slotNumber}${slot.unitNumber ? ` · No. ${slot.unitNumber}` : ""} · ${slot.category.name}`;

/** The client's list now, as a submission would keep it. */
async function listNow(db: Db, scope: { clientId: string; eventId: string }): Promise<SubmittedStay[]> {
  const stays = await db.roomingStay.findMany({
    where: { removedAt: null, salesRequest: { clientId: scope.clientId, eventId: scope.eventId } },
    orderBy: [{ checkIn: "asc" }, { createdAt: "asc" }],
    include: { slot: { select: { slotNumber: true, unitNumber: true, category: { select: { name: true, property: { select: { id: true, name: true } } } } } } },
  });
  return stays.map((stay) => ({ ...snapshotOf(stay), propertyId: stay.slot.category.property.id, property: stay.slot.category.property.name, room: roomWords(stay.slot), slotNumber: stay.slot.slotNumber }));
}

const submittedOf = (json: unknown) => snapshotsOf(json) as SubmittedStay[];

/**
 * A client's submitted versions at an event, the latest first, each with what
 * it changed from the one before — and what has changed since the last one,
 * not yet submitted.
 */
export async function submissionsFor(db: Db, salesRequestId: string, forClient: boolean) {
  const request = await requestOf(db, salesRequestId);
  if (!request.eventId) return { versions: [], pending: [], last: null };
  const scope = { clientId: request.clientId, eventId: request.eventId };
  const [rows, now] = await Promise.all([
    db.roomingSubmission.findMany({ where: scope, orderBy: { number: "asc" }, include: { submittedBy: { select: { name: true, email: true } } } }),
    listNow(db, scope),
  ]);
  let before: SubmittedStay[] | null = null;
  const versions = rows.map((row) => {
    // The team's note for the hotel is not the client's to see.
    const stays = submittedOf(row.stays).map((stay) => (forClient ? { ...stay, hotelNote: undefined } : stay));
    const changes = listChanges(before, stays);
    before = stays;
    return {
      number: row.number,
      submittedAt: row.submittedAt,
      by: row.submittedBy ? (forClient ? "We Lodge" : (row.submittedBy.name ?? row.submittedBy.email)) : forClient ? "you" : "the client",
      changes,
      stays,
    };
  });
  const last = versions.at(-1) ?? null;
  return {
    versions: versions.reverse(),
    pending: last || now.length ? listChanges(last?.stays ?? null, now) : [],
    last: last ? { number: last.number, submittedAt: last.submittedAt } : null,
  };
}

/**
 * Submit the client's list: kept as their next version. Refused when nothing
 * changed since the last. Whoever looks after each property in it at the
 * event (its account manager there, else the request's owner) is told.
 */
export async function submitList(tx: Prisma.TransactionClient, salesRequestId: string, actorId: string | null) {
  const request = await requestOf(tx, salesRequestId);
  if (!request.eventId) throw new TRPCError({ code: "BAD_REQUEST", message: "This request has no event." });
  const scope = { clientId: request.clientId, eventId: request.eventId };
  const [now, lastRow] = await Promise.all([listNow(tx, scope), tx.roomingSubmission.findFirst({ where: scope, orderBy: { number: "desc" } })]);
  const before = lastRow ? submittedOf(lastRow.stays) : null;
  const changes = listChanges(before, now);
  if (!lastRow && now.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Put in at least one guest before submitting." });
  if (lastRow && changes.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: `Nothing has changed since version ${lastRow.number} — there is nothing new to submit.` });
  const number = (lastRow?.number ?? 0) + 1;
  await tx.roomingSubmission.create({ data: { ...scope, salesRequestId, number, stays: now, submittedById: actorId } });

  const byProperty = new Map<string, { name: string; changes: typeof changes }>();
  const names = new Map(now.concat(before ?? []).map((stay) => [stay.property, stay.propertyId]));
  for (const change of changes) {
    const id = names.get(change.property) ?? change.property;
    const entry = byProperty.get(id) ?? { name: change.property, changes: [] };
    entry.changes.push(change);
    byProperty.set(id, entry);
  }
  const summary = [...byProperty.values()].map((entry) => `${entry.name}: ${changeCount(entry.changes)}`).join("\n") || "No stays in it";
  await logAudit(tx, {
    actorId,
    entity: "SalesRequest",
    entityId: salesRequestId,
    summary: actorId ? `Rooming list saved as version ${number}` : `Rooming list submitted by the client — version ${number}`,
    changes: summary.replace(/\n/g, "; "),
  });

  // Whoever looks after the properties in it — those with changes, else all of the client's there.
  const propertyIds = byProperty.size ? [...byProperty.keys()] : [...new Set(now.map((stay) => stay.propertyId))];
  const managers = await tx.scoutingEntry.findMany({ where: { eventId: request.eventId, propertyId: { in: propertyIds }, accountManagerId: { not: null } }, select: { accountManagerId: true } });
  // And the request's own account managers, all of them (2026-11-27).
  const to = [...managers.map((one) => one.accountManagerId), ...(await requestManagers(tx, salesRequestId))];
  const actor = actorId ? await tx.user.findUnique({ where: { id: actorId }, select: { name: true, email: true } }) : null;
  await notify(tx, {
    to,
    actorId,
    kind: "ROOMING_SUBMITTED",
    title: actor ? `${actor.name ?? actor.email} saved ${request.client.name}'s rooming list as version ${number}` : `${request.client.name} submitted their rooming list — version ${number}`,
    body: `${request.event?.name ?? ""}${request.event ? "\n" : ""}${summary}`,
    link: `/sales/${salesRequestId}#rooming`,
  });
  return { number };
}

// --- The rooming lists at a glance, on Operations (doc §6.9, the owner 2026-11-30) ---------------

/**
 * "Have the rooming lists on operations as well, at least an oversight — what's been sent, what
 * hasn't, what's urgent." Every property with rooms sold at the event — the list to the hotel: its
 * deadline, the version sent, what changed since — and every client — their list to us: the link,
 * how many nights are named, the version submitted, what changed since — each with how pressing it is.
 */
export async function roomingOverview(db: Db, eventId: string, today: string) {
  const [nights, stays, versions, submissions, requests, entries] = await Promise.all([
    db.roomNight.findMany({
      where: { eventId, salesState: "SOLD", clientId: { not: null }, slot: { category: { kind: "ROOM" } } },
      select: { slotId: true, date: true, clientId: true, slot: { select: { slotNumber: true, unitNumber: true, category: { select: { name: true, property: { select: { id: true, name: true, type: true } } } } } } },
    }),
    db.roomingStay.findMany({
      where: { salesRequest: { eventId } },
      include: { salesRequest: { select: { clientId: true } }, slot: { select: { slotNumber: true, unitNumber: true, category: { select: { name: true, property: { select: { id: true, name: true } } } } } } },
    }),
    db.roomingVersion.findMany({ where: { eventId }, orderBy: { number: "desc" }, include: { sentBy: { select: { name: true, email: true } } } }),
    db.roomingSubmission.findMany({ where: { eventId }, orderBy: { number: "desc" } }),
    db.salesRequest.findMany({ where: { eventId }, orderBy: { createdAt: "desc" }, select: { id: true, clientId: true, roomingToken: true } }),
    db.scoutingEntry.findMany({ where: { eventId }, select: { propertyId: true, roomingListDeadline: true } }),
  ]);

  // Sold nights, per room and per client; a stay names the nights it covers in its own client's room.
  const sold = new Map<string, Set<string>>(); // `${clientId}:${slotId}` → nights
  const propertyOf = new Map<string, { id: string; name: string; type: string }>();
  for (const night of nights) {
    const key = `${night.clientId}:${night.slotId}`;
    if (!sold.has(key)) sold.set(key, new Set());
    sold.get(key)!.add(dayKey(night.date));
    propertyOf.set(night.slotId, night.slot.category.property);
  }
  const named = new Map<string, Set<string>>();
  for (const stay of stays) {
    if (stay.removedAt || !guestsOf(stay.guests).some(isNamed)) continue;
    const key = `${stay.salesRequest.clientId}:${stay.slotId}`;
    const nightsSold = sold.get(key);
    if (!nightsSold) continue;
    if (!named.has(key)) named.set(key, new Set());
    for (const night of eachNight(stay.checkIn, stay.checkOut)) if (nightsSold.has(dayKey(night))) named.get(key)!.add(dayKey(night));
  }

  // Nights left empty on purpose count as done, like named ones (the owner, 2026-12-10).
  const staysOf = new Map<string, typeof stays>();
  for (const stay of stays) {
    const key = `${stay.salesRequest.clientId}:${stay.slotId}`;
    staysOf.set(key, [...(staysOf.get(key) ?? []), stay]);
  }
  for (const [key, theirs] of staysOf) {
    const nightsSold = sold.get(key);
    if (!nightsSold) continue;
    const empty = leftEmptyNights(
      nightsSold,
      theirs.map((stay) => ({ id: stay.id, checkIn: dayKey(stay.checkIn), checkOut: dayKey(stay.checkOut), endReason: stay.endReason, guests: guestsOf(stay.guests), removed: Boolean(stay.removedAt) })),
    );
    if (!empty.size) continue;
    if (!named.has(key)) named.set(key, new Set());
    for (const night of empty.keys()) named.get(key)!.add(night);
  }

  type Tally = { rooms: number; nights: number; named: number; firstArrival: string | null };
  const tally = (): Tally => ({ rooms: 0, nights: 0, named: 0, firstArrival: null });
  const add = (into: Tally, key: string) => {
    const nightsSold = sold.get(key)!;
    into.rooms += 1;
    into.nights += nightsSold.size;
    into.named += named.get(key)?.size ?? 0;
    const first = [...nightsSold].sort()[0]!;
    if (!into.firstArrival || first < into.firstArrival) into.firstArrival = first;
  };
  const byProperty = new Map<string, Tally & { clients: Set<string> }>();
  const byClient = new Map<string, Tally & { properties: Set<string> }>();
  for (const key of sold.keys()) {
    const [clientId, slotId] = key.split(":") as [string, string];
    const property = propertyOf.get(slotId)!;
    if (!byProperty.has(property.id)) byProperty.set(property.id, { ...tally(), clients: new Set() });
    if (!byClient.has(clientId)) byClient.set(clientId, { ...tally(), properties: new Set() });
    add(byProperty.get(property.id)!, key);
    add(byClient.get(clientId)!, key);
    byProperty.get(property.id)!.clients.add(clientId);
    byClient.get(clientId)!.properties.add(property.name);
  }

  // To the hotel: the last version sent, and what changed on the list since.
  const deadlineOf = new Map(entries.map((entry) => [entry.propertyId, entry.roomingListDeadline ? dayKey(entry.roomingListDeadline) : null]));
  const properties = [...byProperty.entries()].map(([id, counts]) => {
    const property = [...propertyOf.values()].find((one) => one.id === id)!;
    const last = versions.find((version) => version.propertyId === id) ?? null;
    const sent = new Map(snapshotsOf(last?.stays).map((stay) => [stay.stayId, stay]));
    const here = stays.filter((stay) => stay.slot.category.property.id === id);
    const since = { new: 0, changed: 0, removed: 0 };
    for (const stay of here) {
      const was = sent.get(stay.id);
      if (stay.removedAt) {
        if (was) since.removed += 1;
      } else if (!was) since.new += 1;
      else if (stayChanges(was, snapshotOf(stay), () => "", { hotel: true }).length) since.changed += 1;
    }
    const known = new Set(here.map((stay) => stay.id));
    for (const stayId of sent.keys()) if (!known.has(stayId)) since.removed += 1;
    const changes = since.new + since.changed + since.removed;
    const status = !last ? (counts.named ? "not-sent" : "no-names") : changes ? "changes" : "sent";
    const deadline = deadlineOf.get(id) ?? null;
    return {
      id,
      name: property.name,
      type: property.type,
      clients: counts.clients.size,
      rooms: counts.rooms,
      nights: counts.nights,
      named: counts.named,
      firstArrival: counts.firstArrival,
      deadline,
      version: last?.number ?? null,
      sentAt: last?.sentAt ?? null,
      sentBy: last?.sentBy ? (last.sentBy.name ?? last.sentBy.email) : null,
      sentTo: last?.sentTo ?? null,
      since,
      status: status as "no-names" | "not-sent" | "changes" | "sent",
      urgency: roomingUrgency({ done: status === "sent" && counts.named >= counts.nights, deadline, firstArrival: counts.firstArrival }, today),
    };
  });

  // From the client: their link, how much is named, the last version submitted and what changed since.
  const names = new Map((await db.client.findMany({ where: { id: { in: [...byClient.keys()] } }, select: { id: true, name: true } })).map((one) => [one.id, one.name]));
  const clients = [...byClient.entries()].map(([clientId, counts]) => {
    const theirs = requests.filter((request) => request.clientId === clientId);
    const last = submissions.find((submission) => submission.clientId === clientId) ?? null;
    const now: SubmittedStay[] = stays
      .filter((stay) => stay.salesRequest.clientId === clientId && !stay.removedAt)
      .map((stay) => ({ ...snapshotOf(stay), propertyId: stay.slot.category.property.id, property: stay.slot.category.property.name, room: "", slotNumber: stay.slot.slotNumber }));
    const pending = last || now.length ? listChanges(last ? (snapshotsOf(last.stays) as SubmittedStay[]) : null, now).length : 0;
    // The hotels' earliest deadline is when we need their names by.
    const deadline =
      [...counts.properties]
        .map((name) => properties.find((property) => property.name === name)?.deadline ?? null)
        .filter((day): day is string => Boolean(day))
        .sort()[0] ?? null;
    const allNamed = counts.named >= counts.nights;
    const status = allNamed ? "all-named" : counts.named ? "partly" : theirs.some((request) => request.roomingToken) ? "waiting" : "no-link";
    return {
      clientId,
      client: names.get(clientId) ?? "A client",
      salesRequestId: theirs[0]?.id ?? null,
      linkMade: theirs.some((request) => request.roomingToken),
      properties: [...counts.properties].sort(),
      rooms: counts.rooms,
      nights: counts.nights,
      named: counts.named,
      firstArrival: counts.firstArrival,
      deadline,
      submitted: last ? { number: last.number, at: last.submittedAt } : null,
      pending,
      status: status as "no-link" | "waiting" | "partly" | "all-named",
      urgency: roomingUrgency({ done: allNamed && pending === 0, deadline, firstArrival: counts.firstArrival }, today),
    };
  });

  // Extra nights asked for (Ami, 2026-12-11: "the extra night request should be visible somewhere as
  // it's important"): every stay reaching beyond the nights sold to its client, until they are sold.
  const extensions = stays
    .filter((stay) => !stay.removedAt)
    .flatMap((stay) => {
      const nightsSold = sold.get(`${stay.salesRequest.clientId}:${stay.slotId}`) ?? new Set<string>();
      const extra = eachNight(stay.checkIn, stay.checkOut).filter((night) => !nightsSold.has(dayKey(night)));
      if (!extra.length) return [];
      const slot = stay.slot;
      return [
        {
          stayId: stay.id,
          salesRequestId: stay.salesRequestId,
          clientId: stay.salesRequest.clientId,
          client: names.get(stay.salesRequest.clientId) ?? "A client",
          propertyId: slot.category.property.id,
          property: slot.category.property.name,
          room: `${slot.category.name} ${slot.unitNumber ? `No. ${slot.unitNumber}` : `#${slot.slotNumber}`}`,
          guests: guestsOf(stay.guests).filter(isNamed).map(guestName),
          nights: extra.length,
          runs: runs(extra).map((run) => ({ checkIn: dayKey(run.checkIn), checkOut: dayKey(run.checkOut) })),
          askedAt: stay.extraAskedAt,
        },
      ];
    })
    .sort((a, b) => a.runs[0]!.checkIn.localeCompare(b.runs[0]!.checkIn));
  const extraBy = (key: "propertyId" | "clientId", id: string) => extensions.filter((one) => one[key] === id).reduce((sum, one) => sum + one.nights, 0);

  const rank = (one: { urgency: RoomingUrgency }) => urgencyOrder[one.urgency ?? "none"];
  const byDate = (a: { firstArrival: string | null }, b: { firstArrival: string | null }) => (a.firstArrival ?? "9999").localeCompare(b.firstArrival ?? "9999");
  properties.sort((a, b) => rank(a) - rank(b) || byDate(a, b) || a.name.localeCompare(b.name));
  clients.sort((a, b) => rank(a) - rank(b) || byDate(a, b) || a.client.localeCompare(b.client));
  return {
    today,
    properties: properties.map((property) => ({ ...property, extraNights: extraBy("propertyId", property.id) })),
    clients: clients.map((client) => ({ ...client, extraNights: extraBy("clientId", client.clientId) })),
    extensions,
  };
}

// --- "A rooming list has been submitted", on the event and the property (the owner 2026-12-01) ---

/**
 * Every client's rooming list submitted since the property's master list was last sent to it,
 * per property: what the event's page and the property's flag until the next version goes to
 * the hotel. A submission counts for each property it has stays at.
 */
export async function submittedNotSent(db: Db, eventId: string, propertyId?: string) {
  const [submissions, versions] = await Promise.all([
    db.roomingSubmission.findMany({
      where: { eventId },
      orderBy: { submittedAt: "desc" },
      select: { number: true, submittedAt: true, stays: true, salesRequestId: true, submittedById: true, client: { select: { id: true, name: true } } },
    }),
    db.roomingVersion.findMany({ where: { eventId, ...(propertyId ? { propertyId } : {}) }, orderBy: { number: "desc" }, select: { propertyId: true, sentAt: true } }),
  ]);
  const lastSent = new Map<string, Date>();
  for (const version of versions) if (!lastSent.has(version.propertyId)) lastSent.set(version.propertyId, version.sentAt);
  const byProperty = new Map<string, { propertyId: string; property: string; submissions: { clientId: string; client: string; number: number; at: Date; salesRequestId: string | null; byClient: boolean }[] }>();
  for (const submission of submissions) {
    const stays = (Array.isArray(submission.stays) ? submission.stays : []) as { propertyId?: string; property?: string }[];
    const at = new Map<string, string>();
    for (const stay of stays) if (stay.propertyId) at.set(stay.propertyId, stay.property ?? "");
    for (const [id, name] of at) {
      if (propertyId && id !== propertyId) continue;
      const sent = lastSent.get(id);
      if (sent && sent >= submission.submittedAt) continue;
      if (!byProperty.has(id)) byProperty.set(id, { propertyId: id, property: name, submissions: [] });
      const entry = byProperty.get(id)!;
      // A client's latest submission only.
      if (entry.submissions.some((one) => one.clientId === submission.client.id)) continue;
      entry.submissions.push({ clientId: submission.client.id, client: submission.client.name, number: submission.number, at: submission.submittedAt, salesRequestId: submission.salesRequestId, byClient: !submission.submittedById });
    }
  }
  return [...byProperty.values()].sort((a, b) => b.submissions[0]!.at.getTime() - a.submissions[0]!.at.getTime());
}
