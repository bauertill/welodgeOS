import type { Prisma, PrismaClient } from "generated/prisma";

import { dayKey, eachNight, nightsBetween, parseDay } from "~/lib/dates";
import { isApartmentLike } from "~/lib/scouting";
import { endReasonLabel, guestName, isNamed, type Guest } from "~/lib/rooming";
import { guestsOf, runs } from "~/server/rooming";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Where a booking stands on the day, as the team's overview sheet put it
 * ("Checked-in", "Checked-out"): from the check-in and check-out recorded,
 * else from the dates.
 */
export type OverviewStatus = "no-names" | "to-arrive" | "arriving-today" | "not-checked-in" | "in-house" | "leaving-today" | "checked-out";

export type OverviewRow = {
  /** The stay's id, or the booked run's when no one is named in it yet. */
  id: string;
  stayId: string | null;
  salesRequestId: string | null;
  /** The room, so its stays line up as one bar (Ami, 2026-12-11). */
  slotId: string;
  status: OverviewStatus;
  propertyId: string;
  property: string;
  town: string | null;
  client: string;
  roomType: string;
  /** The building's own number, else the room's place in its type ("#3"). */
  unit: string;
  /** What the client bought for this room — the run of sold nights the stay sits in. */
  contracted: { checkIn: string; checkOut: string; nights: number } | null;
  /** When the guests actually come and go, from the rooming list. */
  actual: { checkIn: string; checkOut: string; nights: number } | null;
  occupancy: number;
  capacity: number;
  cleaning: string | null;
  /** Each guest, with their own arrival — guests sharing a room may fly in apart (2026-12-09). */
  guests: { name: string; gender: string | null; email: string | null; nationality: string | null; airport: string | null; flight: string | null; lands: string | null }[];
  /** Why the stay ends before the booking does, when the rooming list says. */
  endReason: string | null;
  endReasonKey: string | null;
  /** The guests as kept — to change them here, without opening the client's list (Ami, 2026-12-11). */
  guestRecords: Guest[];
  /** The guest details the client's list asks for (gender, passport…) — the panel shows those. */
  fields: string[];
  /** Nights of the stay outside what the client bought. */
  extraNights: number;
  /** The day this stay's guests leave and others come in — the room needs a guest-change cleaning (Ami, 2026-12-11: "we mainly work on the master RL so we should see it there"). */
  changeOut: string | null;
  /** The day this stay's guests come in after others left. */
  changeIn: string | null;
  /** When the guest-change cleaning at `changeOut` was arranged — ticked on the overview (2026-12-16). */
  turnoverArrangedAt: Date | null;
  /** The guests need a parking space: ticked on the stay, or a car plate on the list. */
  parking: boolean;
  /** A note on the stock sheet speaks of parking, and no stay here says it needs a space yet. */
  parkingInMemo: boolean;
  /** The Extra night request for the nights beyond the booking, as it stands (2026-12-16). */
  extraRequest: { id: string; hotel: boolean; client: boolean; status: string } | null;
  notes: string | null;
  /** The team's note for the hotel — what goes on the hotel's list instead of the client's notes. */
  hotelNote: string | null;
  /** The stock sheet's notes on the nights booked (Ami, 2026-12-11: "no memo has reflected to the ops"). */
  memos: string[];
  checkedInAt: Date | null;
  checkedOutAt: Date | null;
};

/**
 * The event's overview (doc §6.13, the owner 2026-12-09: "a comprehensive list of all bookings,
 * guest names etc." — the team's WOL26 Overview sheet): one line per room and stay, across every
 * property and client — what was contracted, who actually comes and when, their flight, and where
 * each stands today. A booked run with no one named in it yet is a line of its own.
 */
export async function eventOverview(db: Db, eventId: string, today: string): Promise<OverviewRow[]> {
  const room = {
    slotNumber: true,
    unitNumber: true,
    actualRoomType: true,
    category: { select: { name: true, capacity: true, property: { select: { id: true, name: true, city: true, type: true, cleaning: true } } } },
  } as const;
  const [nights, stays, requests, extraCases] = await Promise.all([
    db.roomNight.findMany({
      // Rooms only — parking spaces are nobody's arrival (doc §3.9).
      where: { eventId, salesState: "SOLD", clientId: { not: null }, slot: { category: { kind: "ROOM" } } },
      select: { slotId: true, date: true, clientId: true, salesRequestId: true, acquisitionNotes: true, salesNotes: true, client: { select: { name: true, shortName: true } }, slot: { select: room } },
    }),
    db.roomingStay.findMany({
      where: { removedAt: null, salesRequest: { eventId } },
      orderBy: [{ checkIn: "asc" }, { createdAt: "asc" }],
      include: { slot: { select: room }, salesRequest: { select: { id: true, clientId: true, client: { select: { name: true, shortName: true } } } } },
    }),
    // A night sold without its request noted still opens the client's list: it is one list per client at an event.
    db.salesRequest.findMany({ where: { eventId }, orderBy: { createdAt: "asc" }, select: { id: true, clientId: true, roomingFields: true } }),
    db.opsCase.findMany({
      where: { eventId, kind: "REQUEST", requestType: "Extra night", stayId: { not: null } },
      orderBy: { createdAt: "desc" },
      select: { id: true, stayId: true, status: true, hotelConfirmedAt: true, clientConfirmedAt: true },
    }),
  ]);
  const extraOf = (stayId: string) => {
    const one = extraCases.find((existing) => existing.stayId === stayId);
    return one ? { id: one.id, hotel: Boolean(one.hotelConfirmedAt), client: Boolean(one.clientConfirmedAt), status: one.status } : null;
  };
  const requestOf = new Map<string, string>();
  for (const request of requests) if (!requestOf.has(request.clientId)) requestOf.set(request.clientId, request.id);
  const fieldsOf = (id: string | null) => requests.find((request) => request.id === id)?.roomingFields ?? [];

  type Slot = (typeof nights)[number]["slot"];
  const unitOf = (slot: Slot) => (slot.unitNumber ? `${isApartmentLike(slot.category.property.type) ? "Apt" : "Room"} ${slot.unitNumber}` : `#${slot.slotNumber}`);
  const span = (checkIn: Date, checkOut: Date) => ({ checkIn: dayKey(checkIn), checkOut: dayKey(checkOut), nights: nightsBetween(checkIn, checkOut) });
  const base = (slot: Slot, client: { name: string; shortName: string | null }) => ({
    propertyId: slot.category.property.id,
    property: slot.category.property.name,
    town: slot.category.property.city,
    client: client.shortName ?? client.name,
    // Run of house: the type the hotel actually gave, once known (Ami, 2026-12-11).
    roomType: slot.actualRoomType ? `${slot.category.name} — ${slot.actualRoomType}` : slot.category.name,
    unit: unitOf(slot),
    capacity: slot.category.capacity,
    cleaning: slot.category.property.cleaning,
  });

  // The client's booked runs, room by room.
  const booked = new Map<string, { slot: Slot; client: { name: string; shortName: string | null }; salesRequestId: string | null; dates: Date[] }>();
  for (const night of nights) {
    const key = `${night.slotId}|${night.clientId}`;
    const entry = booked.get(key) ?? { slot: night.slot, client: night.client!, salesRequestId: night.salesRequestId ?? requestOf.get(night.clientId!) ?? null, dates: [] };
    entry.salesRequestId ??= night.salesRequestId;
    entry.dates.push(night.date);
    booked.set(key, entry);
  }
  const runsOf = new Map([...booked].map(([key, entry]) => [key, runs(entry.dates)]));
  // The stock sheet's notes, night by night, for each room and client.
  const memoNights = new Map<string, { date: string; texts: string[] }[]>();
  for (const night of nights) {
    const texts = [night.acquisitionNotes && `Supplier: ${night.acquisitionNotes.trim()}`, night.salesNotes && `Client: ${night.salesNotes.trim()}`].filter((text): text is string => Boolean(text && text.split(": ")[1]));
    if (!texts.length) continue;
    const key = `${night.slotId}|${night.clientId}`;
    memoNights.set(key, [...(memoNights.get(key) ?? []), { date: dayKey(night.date), texts }]);
  }
  const memosOf = (key: string, from: string, to: string) => [...new Set((memoNights.get(key) ?? []).filter((night) => night.date >= from && night.date < to).flatMap((night) => night.texts))];

  const rows: OverviewRow[] = [];
  const named = new Set<string>();
  for (const stay of stays) {
    const key = `${stay.slotId}|${stay.salesRequest.clientId}`;
    const run = runsOf.get(key)?.find((one) => one.checkIn < stay.checkOut && stay.checkIn < one.checkOut) ?? null;
    // "TBC" or "Empty" is not a guest (the owner, 2026-12-09).
    const guests = guestsOf(stay.guests).filter(isNamed);
    // Its line stands for the run, named or not — no second *No names yet* line for it.
    if (run) named.add(`${key}|${dayKey(run.checkIn)}`);
    const checkIn = dayKey(stay.checkIn);
    const checkOut = dayKey(stay.checkOut);
    const status: OverviewStatus = !guests.length && checkOut > today ? "no-names" : stay.checkedOutAt
      ? "checked-out"
      : stay.checkedInAt
        ? checkOut === today
          ? "leaving-today"
          : checkOut < today
            ? "checked-out"
            : "in-house"
        : checkIn === today
          ? "arriving-today"
          : checkIn > today
            ? "to-arrive"
            : checkOut <= today
              ? "checked-out"
              : "not-checked-in";
    const outside = run ? Math.max(0, nightsBetween(stay.checkIn, run.checkIn)) + Math.max(0, nightsBetween(run.checkOut, stay.checkOut)) : nightsBetween(stay.checkIn, stay.checkOut);
    rows.push({
      id: stay.id,
      stayId: stay.id,
      salesRequestId: stay.salesRequest.id,
      slotId: stay.slotId,
      status,
      endReasonKey: stay.endReason,
      guestRecords: guestsOf(stay.guests),
      fields: fieldsOf(stay.salesRequest.id),
      extraNights: outside,
      changeOut: null,
      changeIn: null,
      turnoverArrangedAt: stay.turnoverArrangedAt,
      parking: stay.parking || guestsOf(stay.guests).some((guest) => Boolean(guest.car?.trim())),
      parkingInMemo: false,
      extraRequest: outside > 0 ? extraOf(stay.id) : null,
      ...base(stay.slot, stay.salesRequest.client),
      contracted: run ? span(run.checkIn, run.checkOut) : null,
      actual: span(stay.checkIn, stay.checkOut),
      occupancy: guests.length,
      guests: guests.map((guest) => ({
        name: guestName(guest),
        gender: guest.gender ?? null,
        email: guest.email ?? null,
        nationality: guest.nationality ?? null,
        airport: guest.airport ?? null,
        flight: guest.flight ?? null,
        lands: guest.lands ?? null,
      })),
      endReason: endReasonLabel(stay.endReason),
      notes: stay.notes,
      hotelNote: stay.hotelNote,
      memos: run ? memosOf(key, dayKey(run.checkIn), dayKey(run.checkOut)) : [],
      checkedInAt: stay.checkedInAt,
      checkedOutAt: stay.checkedOutAt,
    });
  }

  // Booked, but no one named for it yet.
  for (const [key, entry] of booked) {
    for (const run of runsOf.get(key) ?? []) {
      if (named.has(`${key}|${dayKey(run.checkIn)}`)) continue;
      const past = dayKey(run.checkOut) <= today;
      rows.push({
        id: `${key}|${dayKey(run.checkIn)}`,
        stayId: null,
        salesRequestId: entry.salesRequestId,
        slotId: key.split("|")[0]!,
        status: past ? "checked-out" : "no-names",
        endReasonKey: null,
        guestRecords: [],
        fields: fieldsOf(entry.salesRequestId),
        extraNights: 0,
        changeOut: null,
        changeIn: null,
        turnoverArrangedAt: null,
        parking: false,
        parkingInMemo: false,
        extraRequest: null,
        ...base(entry.slot, entry.client),
        contracted: span(run.checkIn, run.checkOut),
        actual: null,
        occupancy: 0,
        guests: [],
        endReason: null,
        notes: null,
        hotelNote: null,
        memos: memosOf(key, dayKey(run.checkIn), dayKey(run.checkOut)),
        checkedInAt: null,
        checkedOutAt: null,
      });
    }
  }

  // Guest changes: one stay leaves and another, with other people, comes in the same day in the same room —
  // or the list says another guest comes in and they are not on it yet.
  const bySlot = new Map<string, OverviewRow[]>();
  for (const row of rows) if (row.actual && row.occupancy) bySlot.set(row.slotId, [...(bySlot.get(row.slotId) ?? []), row]);
  for (const list of bySlot.values()) {
    for (const row of list) {
      const next = list.find((other) => other !== row && other.actual!.checkIn === row.actual!.checkOut);
      const same = next && next.guests.map((guest) => guest.name).sort().join("|") === row.guests.map((guest) => guest.name).sort().join("|");
      if (next && !same) {
        row.changeOut = row.actual!.checkOut;
        next.changeIn = next.actual!.checkIn;
      } else if (!next && row.endReasonKey === "NEXT_GUEST") row.changeOut = row.actual!.checkOut;
    }
  }

  // A memo asking for parking (Paramount, 2026-12-16: "Client: 1 parking spot") with no stay saying so yet.
  for (const row of rows) row.parkingInMemo = !row.parking && row.memos.some((memo) => /park/i.test(memo));

  const startOf = (row: OverviewRow) => (row.actual ?? row.contracted)!.checkIn;
  return rows.sort((a, b) => startOf(a).localeCompare(startOf(b)) || a.property.localeCompare(b.property) || a.client.localeCompare(b.client) || a.unit.localeCompare(b.unit, undefined, { numeric: true }));
}

/**
 * What else the overview needs beyond its stays (the team, 2026-12-16):
 * - **Our rooms not sold** — bought and held for nobody, room by room, as runs of nights — so a
 *   client's urgent "do you have a room for one or two nights?" is answered from the overview;
 * - **Parking** per client and property: the spaces sold to them on each night, and how many of
 *   their stays need one that night.
 */
export async function overviewStock(db: Db, eventId: string) {
  const room = { slotNumber: true, unitNumber: true, category: { select: { name: true, property: { select: { id: true, name: true, type: true } } } } } as const;
  const [unsold, parkingNights, parkingStays] = await Promise.all([
    db.roomNight.findMany({
      where: { eventId, acquisitionState: "BOUGHT", salesState: { notIn: ["SOLD", "BLOCKED"] }, slot: { category: { kind: "ROOM" } } },
      select: { slotId: true, date: true, slot: { select: room } },
    }),
    db.roomNight.findMany({
      where: { eventId, salesState: "SOLD", clientId: { not: null }, slot: { category: { kind: "PARKING" } } },
      select: { date: true, client: { select: { name: true, shortName: true } }, slot: { select: { category: { select: { property: { select: { id: true, name: true } } } } } } },
    }),
    db.roomingStay.findMany({
      where: { removedAt: null, salesRequest: { eventId } },
      select: { checkIn: true, checkOut: true, parking: true, guests: true, slot: { select: { category: { select: { propertyId: true } } } }, salesRequest: { select: { client: { select: { name: true, shortName: true } } } } },
    }),
  ]);
  const bySlot = new Map<string, { slot: (typeof unsold)[number]["slot"]; dates: Date[] }>();
  for (const night of unsold) {
    const entry = bySlot.get(night.slotId) ?? { slot: night.slot, dates: [] };
    entry.dates.push(night.date);
    bySlot.set(night.slotId, entry);
  }
  const free = [...bySlot].flatMap(([slotId, entry]) =>
    runs(entry.dates).map((run) => ({
      slotId,
      propertyId: entry.slot.category.property.id,
      property: entry.slot.category.property.name,
      roomType: entry.slot.category.name,
      unit: entry.slot.unitNumber ? `${isApartmentLike(entry.slot.category.property.type) ? "Apt" : "Room"} ${entry.slot.unitNumber}` : `#${entry.slot.slotNumber}`,
      checkIn: dayKey(run.checkIn),
      checkOut: dayKey(run.checkOut),
    })),
  );

  const parking = new Map<string, { client: string; propertyId: string; property: string; spaces: Map<string, number>; needed: Map<string, number> }>();
  const keyOf = (client: string, propertyId: string) => `${client}|${propertyId}`;
  for (const night of parkingNights) {
    const client = night.client!.shortName ?? night.client!.name;
    const property = night.slot.category.property;
    const entry = parking.get(keyOf(client, property.id)) ?? { client, propertyId: property.id, property: property.name, spaces: new Map(), needed: new Map() };
    entry.spaces.set(dayKey(night.date), (entry.spaces.get(dayKey(night.date)) ?? 0) + 1);
    parking.set(keyOf(client, property.id), entry);
  }
  for (const stay of parkingStays) {
    if (!stay.parking && !guestsOf(stay.guests).some((guest) => Boolean(guest.car?.trim()))) continue;
    const client = stay.salesRequest.client.shortName ?? stay.salesRequest.client.name;
    const entry = parking.get(keyOf(client, stay.slot.category.propertyId));
    if (!entry) continue;
    for (const night of eachNight(stay.checkIn, stay.checkOut)) entry.needed.set(dayKey(night), (entry.needed.get(dayKey(night)) ?? 0) + 1);
  }
  return {
    free,
    parking: [...parking.values()].map((entry) => {
      const over = [...entry.needed].filter(([night, n]) => n > (entry.spaces.get(night) ?? 0)).map(([night]) => night).sort();
      return {
        client: entry.client,
        propertyId: entry.propertyId,
        property: entry.property,
        spaces: Math.max(0, ...entry.spaces.values()),
        needed: Math.max(0, ...entry.needed.values()),
        over,
      };
    }),
  };
}

/** A day "2027-06-01" a number of days on. */
export const dayAfter = (day: string, days = 1) => dayKey(new Date(parseDay(day).getTime() + days * 86_400_000));
