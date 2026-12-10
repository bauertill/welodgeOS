/**
 * The cost analysis (doc §4.14, the owner 2026-12-08): what a client's booking comes to, laid out
 * as the team's spreadsheets were — one section per agreement (the main agreement, then each
 * addendum), its rooms as Schedule 2.1 lines, its other charges, totals and payments — worked out
 * from the room-nights sold, never typed. A saved version keeps what it said on the day; the
 * next one says what changed.
 */
import { formatDate, formatMoney } from "~/lib/format";

export type CaLine = {
  property: string;
  city: string | null;
  roomType: string;
  rooms: number;
  /** YYYY-MM-DD. */
  checkIn: string;
  checkOut: string;
  nights: number;
  rateCents: number;
  totalCents: number;
  /** For rooms not under an agreement yet: "Blocked", "Requested". */
  note?: string | null;
};

export type CaExtra = {
  name: string;
  forWhat: string | null;
  quantity: number;
  per: "NIGHT" | "DAY";
  fromDate: string;
  untilDate: string;
  units: number;
  rateCents: number;
  totalCents: number;
};

/** A service besides the rooms the client pays us for (doc §4.15): transfers, a meeting room. */
export type CaService = {
  title: string;
  /** Written into the agreement with the rooms. */
  inAgreement: boolean;
  lines: { description: string; unit: string | null; quantity: number; priceCents: number; totalCents: number }[];
  totalCents: number;
};

export type CaPayment = {
  description: string;
  /** YYYY-MM-DD. */
  dueOn: string;
  percent: string | null;
  amountCents: number | null;
  status: "TO_BE_PAID" | "INVOICE_REQUESTED" | "INVOICE_RECEIVED" | "INVOICE_ISSUED" | "PAID" | "REFUND" | string;
  paidOn: string | null;
};

export type CaSection = {
  /** The contract's id, or "pending" for rooms not under an agreement yet. */
  key: string;
  /** "Main agreement", "Addendum 1", "Not under an agreement yet". */
  title: string;
  contractName: string | null;
  signedOn: string | null;
  currency: string;
  lines: CaLine[];
  extras: CaExtra[];
  /** Services besides the rooms (2026-12-10) — absent in versions saved before. */
  services?: CaService[];
  roomNights: number;
  /** Rooms and charges, worked out from what is sold now. */
  netCents: number;
  /** The total the agreement was signed at, before taxes — to show when the rooms have changed since. */
  signedNetCents: number | null;
  /** Taxes on top, as signed. */
  taxCents: number | null;
  payments: CaPayment[];
};

export type CaSnapshot = {
  clientName: string;
  eventName: string | null;
  sections: CaSection[];
  /** Per currency: a booking in two currencies is never added together. */
  totals: { currency: string; netCents: number; taxCents: number; grossCents: number; roomNights: number }[];
};

type Night = { slotId: string; date: string; rateCents: number; property: string; city: string | null; roomType: string; note?: string | null };

const DAY_MS = 86_400_000;
const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
const nightsFrom = (checkIn: string, checkOut: string) => Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / DAY_MS);

/**
 * Room-nights into lines: each room's nights in a row at one rate are a stay; stays of the same
 * room type, dates and rate are one line with its number of rooms — "26 Queen Rooms, 8–31 Jul, $420".
 */
export function linesFrom(nights: Night[]): CaLine[] {
  const bySlot = new Map<string, Night[]>();
  for (const night of nights) bySlot.set(night.slotId, [...(bySlot.get(night.slotId) ?? []), night]);
  const stays: Omit<CaLine, "rooms" | "nights" | "totalCents">[] = [];
  for (const own of bySlot.values()) {
    own.sort((a, b) => a.date.localeCompare(b.date));
    let start = own[0]!;
    let last = own[0]!;
    const close = () =>
      stays.push({ property: start.property, city: start.city, roomType: start.roomType, checkIn: start.date, checkOut: nextDay(last.date), rateCents: start.rateCents, note: start.note ?? null });
    for (const night of own.slice(1)) {
      if (night.date === nextDay(last.date) && night.rateCents === start.rateCents && (night.note ?? null) === (start.note ?? null)) {
        last = night;
        continue;
      }
      close();
      start = night;
      last = night;
    }
    close();
  }
  const lines = new Map<string, CaLine>();
  for (const stay of stays) {
    const key = [stay.property, stay.roomType, stay.checkIn, stay.checkOut, stay.rateCents, stay.note ?? ""].join("|");
    const line = lines.get(key);
    const nights = nightsFrom(stay.checkIn, stay.checkOut);
    if (line) {
      line.rooms += 1;
      line.totalCents += nights * stay.rateCents;
    } else lines.set(key, { ...stay, rooms: 1, nights, totalCents: nights * stay.rateCents });
  }
  return [...lines.values()].sort(
    (a, b) => a.property.localeCompare(b.property) || a.roomType.localeCompare(b.roomType) || a.checkIn.localeCompare(b.checkIn) || a.checkOut.localeCompare(b.checkOut),
  );
}

export function totalsOf(sections: CaSection[]): CaSnapshot["totals"] {
  const totals = new Map<string, CaSnapshot["totals"][number]>();
  for (const section of sections) {
    const total = totals.get(section.currency) ?? { currency: section.currency, netCents: 0, taxCents: 0, grossCents: 0, roomNights: 0 };
    total.netCents += section.netCents;
    total.taxCents += section.taxCents ?? 0;
    total.grossCents += section.netCents + (section.taxCents ?? 0);
    total.roomNights += section.roomNights;
    totals.set(section.currency, total);
  }
  return [...totals.values()];
}

const day = (value: string) => formatDate(new Date(`${value}T00:00:00Z`));
const stayOf = (line: Pick<CaLine, "checkIn" | "checkOut">) => `${day(line.checkIn)} – ${day(line.checkOut)}`;
const rooms = (count: number) => `${count} ${count === 1 ? "room" : "rooms"}`;

/**
 * What changed from one version to the next, in sentences (the owner 2026-12-08: "see what it
 * was and what it was changed to"): rooms added, cancelled, moved to other dates or another
 * rate, charges added or gone, and each section's total.
 */
export function changesBetween(before: CaSnapshot, after: CaSnapshot): string[] {
  const changes: string[] = [];
  const titles = [...new Set([...before.sections.map((s) => s.title), ...after.sections.map((s) => s.title)])];
  for (const title of titles) {
    const was = before.sections.find((s) => s.title === title);
    const now = after.sections.find((s) => s.title === title);
    const currency = (now ?? was)!.currency;
    const money = (cents: number) => formatMoney(cents, currency);
    const prefix = titles.length > 1 ? `${title}: ` : "";
    if (!was) {
      changes.push(`${title} added — ${rooms(now!.lines.reduce((sum, l) => sum + l.rooms, 0))}, ${money(now!.netCents)}`);
      continue;
    }
    if (!now) {
      changes.push(`${title} gone — it was ${money(was.netCents)}`);
      continue;
    }
    const key = (line: CaLine) => [line.property, line.roomType, line.checkIn, line.checkOut, line.rateCents, line.note ?? ""].join("|");
    const wasLines = new Map(was.lines.map((line) => [key(line), line]));
    const nowLines = new Map(now.lines.map((line) => [key(line), line]));
    const removed: CaLine[] = [];
    const added: CaLine[] = [];
    for (const [k, line] of wasLines) {
      const other = nowLines.get(k);
      if (!other) removed.push(line);
      else if (other.rooms !== line.rooms)
        changes.push(`${prefix}${line.roomType}, ${line.property}, ${stayOf(line)}: ${rooms(line.rooms)} → ${rooms(other.rooms)}`);
    }
    for (const [k, line] of nowLines) if (!wasLines.has(k)) added.push(line);
    // The same rooms on other dates or at another rate read as one change, not a cancellation and a booking.
    for (const old of [...removed]) {
      const match = added.find((line) => line.property === old.property && line.roomType === old.roomType && line.rooms === old.rooms);
      if (!match) continue;
      removed.splice(removed.indexOf(old), 1);
      added.splice(added.indexOf(match), 1);
      const what = [
        stayOf(old) !== stayOf(match) ? `${stayOf(old)} → ${stayOf(match)}` : null,
        old.rateCents !== match.rateCents ? `${money(old.rateCents)} → ${money(match.rateCents)} a night` : null,
        (old.note ?? null) !== (match.note ?? null) ? `${old.note ?? "under the agreement"} → ${match.note ?? "under the agreement"}` : null,
      ].filter(Boolean);
      changes.push(`${prefix}${rooms(old.rooms)} ${old.roomType}, ${old.property}: ${what.join(", ")}`);
    }
    for (const line of removed) changes.push(`${prefix}${rooms(line.rooms)} ${line.roomType}, ${line.property}, ${stayOf(line)} — cancelled`);
    for (const line of added) changes.push(`${prefix}+ ${rooms(line.rooms)} ${line.roomType}, ${line.property}, ${stayOf(line)} at ${money(line.rateCents)} a night`);
    const extraKey = (extra: CaExtra) => [extra.name, extra.forWhat ?? "", extra.fromDate, extra.untilDate, extra.rateCents, extra.quantity].join("|");
    const wasExtras = new Set(was.extras.map(extraKey));
    const nowExtras = new Set(now.extras.map(extraKey));
    for (const extra of was.extras) if (!nowExtras.has(extraKey(extra))) changes.push(`${prefix}${extra.name}${extra.forWhat ? ` for ${extra.forWhat}` : ""} — gone (${money(extra.totalCents)})`);
    for (const extra of now.extras) if (!wasExtras.has(extraKey(extra))) changes.push(`${prefix}+ ${extra.name}${extra.forWhat ? ` for ${extra.forWhat}` : ""}: ${money(extra.totalCents)}`);
    const serviceKey = (service: CaService) => [service.title, service.totalCents].join("|");
    const wasServices = new Set((was.services ?? []).map(serviceKey));
    const nowServices = new Set((now.services ?? []).map(serviceKey));
    for (const service of was.services ?? []) if (!nowServices.has(serviceKey(service))) changes.push(`${prefix}${service.title} — gone (${money(service.totalCents)})`);
    for (const service of now.services ?? []) if (!wasServices.has(serviceKey(service))) changes.push(`${prefix}+ ${service.title}: ${money(service.totalCents)}`);
    if (was.netCents !== now.netCents) changes.push(`${prefix}total ${money(was.netCents)} → ${money(now.netCents)}`);
  }
  return changes;
}
