import { TRPCError } from "@trpc/server";

import type { Prisma, PrismaClient } from "generated/prisma";

import { dayKey, eachNight, nightsBetween, parseDay } from "~/lib/dates";
import { formatDate } from "~/lib/format";
import { guestName, isNamed, leftEmptyNights, roomingExtraFields, stayChanges, type StaySnapshot } from "~/lib/rooming";
import { STYLE, workbook, type Sheet } from "~/lib/xlsx";
import { masterList, snapshotOf, snapshotsOf } from "~/server/rooming";

type Snapshot = StaySnapshot & { clientId?: string; client?: string };
type Db = PrismaClient | Prisma.TransactionClient;

/**
 * A property's master rooming list as an Excel file, for the hotel (doc §6.9):
 * every room we have booked there at the event — every client's — read at a
 * glance: a few lines saying whose list it is, which version and the check-in
 * times, then one row per guest with the client, room, dates, name and who
 * they share with; every row changed since the last version in yellow, and a
 * second sheet listing those changes, cancellations included. `version` gives
 * that version as it was sent; `sending` labels the list now as the version
 * about to be emailed.
 */
export async function masterWorkbook(db: Db, eventId: string, propertyId: string, { version: wanted = null, sending = null }: { version?: number | null; sending?: { number: number; by: string } | null } = {}) {
  const master = await masterList(db, eventId, propertyId);
  const event = await db.event.findUnique({ where: { id: eventId }, select: { name: true } });
  const versions = await db.roomingVersion.findMany({ where: { eventId, propertyId }, orderBy: { number: "asc" }, include: { sentBy: { select: { name: true, email: true } } } });

  let current: Snapshot[];
  let previous: Snapshot[] | null;
  let label: string;
  let compared: number | null;
  if (wanted) {
    const version = versions.find((one) => one.number === wanted);
    if (!version) throw new TRPCError({ code: "NOT_FOUND", message: `There is no V${wanted}.` });
    current = snapshotsOf(version.stays) as Snapshot[];
    const before = versions.find((one) => one.number === wanted - 1);
    previous = before ? (snapshotsOf(before.stays) as Snapshot[]) : null;
    compared = before?.number ?? null;
    label = `V${version.number} — sent ${formatDate(version.sentAt)}${version.sentBy ? ` by ${version.sentBy.name ?? version.sentBy.email}` : ""}`;
  } else {
    const stays = await db.roomingStay.findMany({
      where: { removedAt: null, salesRequest: { eventId }, slot: { category: { propertyId } } },
      include: { salesRequest: { select: { clientId: true, client: { select: { name: true } } } } },
      orderBy: { checkIn: "asc" },
    });
    current = stays.map((stay) => ({ ...snapshotOf(stay), clientId: stay.salesRequest.clientId, client: stay.salesRequest.client.name }));
    const last = versions.at(-1);
    previous = last ? (snapshotsOf(last.stays) as Snapshot[]) : null;
    compared = last?.number ?? null;
    label = sending ? `V${sending.number} — sent ${formatDate(new Date())} by ${sending.by}` : last ? `V${last.number + 1} — the latest, not yet marked as sent` : "V1 — the first list";
  }

  // A stay of "TBC" or "Empty" only names nobody: its nights go to the hotel as *To be named* (2026-12-09).
  current = current.filter((stay) => stay.guests.some(isNamed));
  previous = previous && previous.filter((stay) => stay.guests.some(isNamed));

  // Every room the file may name — the clients' now, and any a version had.
  const known = new Map(master.clients.flatMap((client) => client.rooms.map((room) => [room.slotId, { ...room, client: client.client }] as const)));
  const slotIds = [...new Set([...current, ...(previous ?? [])].map((stay) => stay.slotId))].filter((id) => !known.has(id));
  const slots = await db.roomSlot.findMany({ where: { id: { in: slotIds } }, select: { id: true, slotNumber: true, unitNumber: true, actualRoomType: true, category: { select: { name: true } } } });
  const roomOf = (slotId: string) => {
    const room = known.get(slotId);
    const slot = slots.find((one) => one.id === slotId);
    const category = room?.category ?? slot?.category.name ?? "";
    const actual = room ? room.actualRoomType : (slot?.actualRoomType ?? null);
    // Run of house: the type the hotel actually gave, once known (Ami, 2026-12-11).
    return { category, type: actual ? `${category} — ${actual}` : category, unitNumber: room?.unitNumber ?? slot?.unitNumber ?? null, slotNumber: room?.slotNumber ?? slot?.slotNumber ?? 0 };
  };
  const actualType = (room: { category: string; actualRoomType: string | null }) => (room.actualRoomType ? `${room.category} — ${room.actualRoomType}` : room.category);
  const roomLabel = (slotId: string) => {
    const room = roomOf(slotId);
    return `${room.category} ${room.unitNumber ? `No. ${room.unitNumber}` : `(our room ${room.slotNumber})`}`;
  };
  const day = (key: string) => formatDate(parseDay(key));

  // Stays asking for nights beyond their booking — extension requests (the owner 2026-12-01: "highlight
  // the rows in yellow that asked for an extension, with a note"). As they stand now.
  const extension = new Map<string, string>();
  for (const client of master.clients)
    for (const room of client.rooms)
      for (const stay of room.stays)
        if (!stay.removed && stay.extraNights > 0)
          extension.set(stay.id, `Extension requested: ${stay.extraNights} extra night${stay.extraNights === 1 ? "" : "s"} (${stay.extra.map((run) => `${day(run.checkIn)} – ${day(run.checkOut)}`).join(", ")}) — to be confirmed`);
  const asksExtension = current.some((stay) => extension.has(stay.stayId));

  // Extra details any client's list asks for get a column.
  const asked = await db.salesRequest.findMany({ where: { eventId, clientId: { in: master.clients.map((one) => one.clientId) } }, select: { roomingFields: true } });
  const extras = roomingExtraFields.filter((field) => asked.some((one) => one.roomingFields.includes(field.key)));
  // The room first, the same on every line of it, so a room split between guests reads as one (Ami,
  // 2026-12-11: "difficult to see the split of the period within the same unit"); the hotel's number
  // beside it once known. The notes column is the team's note for the hotel — never the client's own,
  // which may speak of rates.
  const header = ["Client", "Room", "Room no.", "Room type", "Arrival", "Departure", "Nights", ...(asksExtension ? ["Extension"] : []), "Last name", "First name", "Sharing with", ...extras.map((field) => field.label), "Airport", "Flight No.", "Landing Time", "Note from We Lodge", ...(previous ? [`Change since V${compared}`] : [])];

  type Line = { sort: string; room: string; cells: (string | number | null)[]; changed: boolean; extension?: boolean };
  const lines: Line[] = [];
  const before = new Map((previous ?? []).map((stay) => [stay.stayId, stay]));
  let guests = 0;
  const key = (client: string, room: { category: string; unitNumber: string | null; slotNumber: number }, date: string, i: number) => `${client}|${room.unitNumber ?? "~"}|${room.category}|${String(room.slotNumber).padStart(5, "0")}|${date}|${i}`;
  for (const stay of current) {
    const room = roomOf(stay.slotId);
    const was = before.get(stay.stayId);
    const changes = previous && was ? stayChanges(was, stay, roomLabel, { hotel: true }) : [];
    const change = !previous ? null : !was ? "New" : changes.length ? `Changed: ${changes.join("; ")}` : "";
    const client = stay.client ?? "";
    stay.guests.forEach((guest, i) => {
      guests++;
      lines.push({
        sort: key(client, room, stay.checkIn, i),
        room: `${client}|${stay.slotId}`,
        changed: Boolean(change),
        extension: extension.has(stay.stayId),
        cells: [
          client,
          `${room.category} ${room.slotNumber}`,
          room.unitNumber,
          room.type,
          day(stay.checkIn),
          day(stay.checkOut),
          nightsBetween(parseDay(stay.checkIn), parseDay(stay.checkOut)),
          ...(asksExtension ? [extension.get(stay.stayId) ?? null] : []),
          guest.lastName,
          guest.firstName,
          stay.guests.filter((_, j) => j !== i).map(guestName).join(", ") || null,
          ...extras.map((field) => guest[field.key] ?? null),
          // Each guest's own arrival (2026-12-09).
          guest.airport ?? null,
          guest.flight ?? null,
          guest.lands ?? null,
          stay.hotelNote ?? null,
          ...(previous ? [change] : []),
        ],
      });
    });
  }
  // The live list also shows booked nights nobody is named for yet, so the hotel sees every room booked.
  let roomCount = 0;
  if (!wanted) {
    for (const client of master.clients) {
      for (const room of client.rooms) {
        roomCount++;
        const named = new Set(current.filter((stay) => stay.slotId === room.slotId).flatMap((stay) => eachNight(parseDay(stay.checkIn), parseDay(stay.checkOut)).map(dayKey)));
        // Nights left empty on purpose go as such, not *To be named* (the owner, 2026-12-10).
        const sold = new Set(room.booked.flatMap((booked) => eachNight(parseDay(booked.checkIn), parseDay(booked.checkOut)).map(dayKey)));
        const empty = leftEmptyNights(sold, room.stays);
        const labelOf = (night: Date) => {
          const reason = empty.get(dayKey(night));
          return reason === "EARLY_DEPARTURE" ? "Empty — early check-out" : reason === "GAP" ? "Empty — between guests" : "To be named";
        };
        for (const booked of room.booked) {
          const free = eachNight(parseDay(booked.checkIn), parseDay(booked.checkOut)).filter((night) => !named.has(dayKey(night)));
          let start: Date | null = null;
          let last: Date | null = null;
          let label = "";
          const flush = () => {
            if (!start || !last) return;
            const out = new Date(last.getTime() + 864e5);
            lines.push({
              sort: key(client.client, room, dayKey(start), 9),
              room: `${client.client}|${room.slotId}`,
              changed: false,
              cells: [client.client, `${room.category} ${room.slotNumber}`, room.unitNumber, actualType(room), formatDate(start), formatDate(out), nightsBetween(start, out), ...(asksExtension ? [null] : []), label, null, null, ...extras.map(() => null), null, null, null, null, ...(previous ? [""] : [])],
            });
          };
          for (const night of free) {
            if (last && night.getTime() - last.getTime() === 864e5 && labelOf(night) === label) last = night;
            else {
              flush();
              start = night;
              last = night;
              label = labelOf(night);
            }
          }
          flush();
        }
      }
    }
  } else roomCount = new Set(current.map((stay) => stay.slotId)).size;
  lines.sort((a, b) => a.sort.localeCompare(b.sort));

  const changedCount = lines.filter((line) => line.changed).length;
  const extensionCount = current.filter((stay) => extension.has(stay.stayId)).length;
  const cancelledCount = previous ? previous.filter((was) => !current.some((stay) => stay.stayId === was.stayId)).length : 0;
  const clientCount = wanted ? new Set(current.map((stay) => stay.clientId)).size : master.clients.length;
  const top: (string | number | null)[][] = [
    [`Rooming list — ${master.property.name}`],
    [`From We Lodge${event ? ` · ${event.name}` : ""} · ${clientCount} client${clientCount === 1 ? "" : "s"}`],
    [`Version: ${label}`],
    ...(master.property.times ? [[`At the property: ${master.property.times}`]] : []),
    [`${roomCount} room${roomCount === 1 ? "" : "s"} · ${guests} guest${guests === 1 ? "" : "s"} named${previous ? (changedCount || cancelledCount ? ` · rows in yellow changed since V${compared} — see the "Changes since V${compared}" sheet` : ` · no changes since V${compared}`) : ""}`],
    ...(extensionCount ? [[`${extensionCount} stay${extensionCount === 1 ? " asks" : "s ask"} for extra nights — highlighted in strong yellow, see the Extension column`]] : []),
    [],
  ];
  const headerRow = top.length;
  const rowStyles: Record<number, number> = { 0: STYLE.title };
  for (let i = 1; i < headerRow - 1; i++) rowStyles[i] = STYLE.muted;
  // Each room's lines together: a line above each room, every other room shaded.
  let shaded = true;
  lines.forEach((line, i) => {
    const first = i === 0 || lines[i - 1]!.room !== line.room;
    if (first) shaded = !shaded;
    const r = headerRow + 1 + i;
    if (line.extension) rowStyles[r] = first ? STYLE.extensionTop : STYLE.extension;
    else if (line.changed) rowStyles[r] = first ? STYLE.highlightTop : STYLE.highlight;
    else rowStyles[r] = shaded ? (first ? STYLE.shadedTop : STYLE.shaded) : first ? STYLE.top : STYLE.plain;
  });
  const sheets: Sheet[] = [
    {
      name: "Rooming list",
      rows: [...top, header, ...lines.map((line) => line.cells)],
      headerRow,
      rowStyles,
      widths: [20, 14, 10, 22, 13, 13, 7, ...(asksExtension ? [48] : []), 18, 18, 24, ...extras.map(() => 16), 10, 12, 12, 28, ...(previous ? [36] : [])],
    },
  ];

  if (previous) {
    const now = new Map(current.map((stay) => [stay.stayId, stay]));
    const rows: (string | number | null)[][] = [];
    const removed: number[] = [];
    for (const stay of current) {
      const was = before.get(stay.stayId);
      if (!was) rows.push(["New", stay.client ?? "", roomLabel(stay.slotId), stay.guests.map(guestName).join(", "), null, `${day(stay.checkIn)} – ${day(stay.checkOut)}`]);
      else {
        const changes = stayChanges(was, stay, roomLabel, { hotel: true });
        if (changes.length) rows.push(["Changed", stay.client ?? "", roomLabel(stay.slotId), stay.guests.map(guestName).join(", "), `${roomLabel(was.slotId)}, ${day(was.checkIn)} – ${day(was.checkOut)}`, changes.join("; ")]);
      }
    }
    for (const was of previous) {
      if (now.has(was.stayId)) continue;
      removed.push(rows.length + 3);
      rows.push(["Cancelled", was.client ?? "", roomLabel(was.slotId), was.guests.map(guestName).join(", "), `${day(was.checkIn)} – ${day(was.checkOut)}`, "No longer staying"]);
    }
    const styles: Record<number, number> = { 0: STYLE.title };
    for (const row of removed) styles[row] = STYLE.removed;
    sheets.push({
      name: `Changes since V${compared}`,
      rows: [[`Changes since V${compared}`], [], ["Change", "Client", "Room", "Guests", "Was", "Now"], ...(rows.length ? rows : [["No changes", null, null, null, null, null]])],
      headerRow: 2,
      rowStyles: styles,
      widths: [12, 20, 28, 34, 34, 60],
    });
  }

  const file = await workbook(sheets);
  const name = `Rooming list${wanted ? ` V${wanted}` : sending ? ` V${sending.number}` : ""} - ${master.property.name}${event ? ` - ${event.name}` : ""}.xlsx`.replace(/[\\/:*?"<>|]/g, "-");
  return { file, name };
}
