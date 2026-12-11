import { parseDay } from "~/lib/dates";
import { formatRange } from "~/lib/format";

/**
 * The rooming list's vocabulary (doc §6.9), shared by the server, the sheet
 * and the Excel file.
 */

/** Details a client's list can also ask for, per guest — switched on by the team per list. */
export const roomingExtraFields = [
  { key: "gender", label: "Gender", placeholder: "F / M" },
  { key: "nationality", label: "Nationality", placeholder: "e.g. Belgian" },
  { key: "passport", label: "Passport no.", placeholder: "" },
  { key: "email", label: "Email", placeholder: "Their own, active email — for check-in" },
  // Parking (Ami, 2026-12-10): left empty when the guest has no car — never a missing detail.
  { key: "car", label: "Car plate (parking)", placeholder: "Plate, if they park" },
] as const;

export type RoomingExtraKey = (typeof roomingExtraFields)[number]["key"];
export const isExtraKey = (key: string): key is RoomingExtraKey => roomingExtraFields.some((field) => field.key === key);

/**
 * Each guest's own arrival — always asked, and per guest, as guests sharing a room may fly in apart
 * (the owner, 2026-12-09: "guests can have different flights. And airport is important as well").
 * The flight number above all: with it a delay can be followed.
 */
export const travelFields = [
  { key: "airport", label: "Airport", placeholder: "Airport", max: 60 },
  // Named so by the owner, 2026-12-09: "make it Flight No. & Landing Time".
  { key: "flight", label: "Flight No.", placeholder: "Flight No.", max: 20 },
  { key: "lands", label: "Landing Time", placeholder: "Landing Time", max: 40 },
] as const;
export type TravelKey = (typeof travelFields)[number]["key"];

export type Guest = { firstName: string; lastName: string } & Partial<Record<RoomingExtraKey | TravelKey, string>>;

/** A travel detail as kept: a flight number in capitals, "lh5692" → "LH5692"; an airport code too. */
export function tidyTravel(key: TravelKey, value: string) {
  const text = value.trim().replace(/\s+/g, " ");
  if (key === "flight") return text.toUpperCase();
  if (key === "airport" && /^[a-z]{3,4}$/i.test(text)) return text.toUpperCase();
  return text;
}

/** A guest's arrival in words: "LAX · LH 5692 · lands 14:30" — empty when nothing is known. */
export const arrivalOf = (guest: Partial<Record<TravelKey, string>>) => [guest.airport, guest.flight, guest.lands && `lands ${guest.lands}`].filter(Boolean).join(" · ");
export const hasTravel = (guest: Partial<Record<TravelKey, string>>) => travelFields.some((field) => guest[field.key]);

/**
 * Why a stay ends before the room's booking does — asked when the dates leave the room's last
 * nights unnamed and no one follows straight on (the owner, 2026-12-09): a guest change with
 * someone else coming, a guest change with the room empty a while first, or an early check-out.
 */
export const stayEndReasons = [
  { key: "NEXT_GUEST", label: "Guest change — another guest comes in", short: "Guest change" },
  { key: "GAP", label: "Guest change — the room stays empty for a while first", short: "Empty a while, then a new guest" },
  { key: "EARLY_DEPARTURE", label: "Early check-out — no one after", short: "Early check-out" },
] as const;
export type StayEndReason = (typeof stayEndReasons)[number]["key"];
export const endReasonLabel = (key: string | null | undefined) => stayEndReasons.find((one) => one.key === key)?.short ?? null;

/** The booked run a stay starts in, when the stay leaves before it ends and no stay in the room starts on its check-out — else null. */
export function endsEarly(
  room: { booked: { checkIn: string; checkOut: string }[]; stays: { id: string; checkIn: string; removed?: boolean; guests?: { firstName: string; lastName: string }[] }[] },
  stay: { id?: string; checkIn: string; checkOut: string },
) {
  if (!stay.checkIn || !stay.checkOut) return null;
  const run = room.booked.find((one) => one.checkIn <= stay.checkIn && stay.checkIn < one.checkOut);
  if (!run || stay.checkOut >= run.checkOut) return null;
  // Someone follows straight on — not a stay of "Empty" or "TBC" only.
  if (room.stays.some((other) => other.id !== stay.id && !other.removed && other.checkIn === stay.checkOut && (!other.guests || other.guests.some((guest) => isNamed(guest))))) return null;
  return run;
}

export const guestName = (guest: { firstName: string; lastName: string }) => [guest.firstName, guest.lastName].filter(Boolean).join(" ");

/**
 * Words a list puts where a name is not known yet — "TBC", "Empty", "Guest 2", "XXX" — which are
 * not a person (the owner, 2026-12-09: "the system should not count TBC or Empty as a person").
 * Such a stay keeps its dates, but its nights count as not named.
 */
const PLACEHOLDER_WORDS = new Set(["tbc", "tba", "tbd", "tbn", "tbs", "empty", "vacant", "free", "none", "unknown", "unnamed", "noname", "na", "n a", "nn", "guest", "name", "names", "pending", "open", "hold", "blocked"]);
const PLACEHOLDER_PHRASE = /^(to be (confirmed|advised|announced|named|defined|determined|decided)|not (known|named|yet named|confirmed)( yet)?|no (name|guest|one)( yet)?|name (tbc|tba|tbd|to follow)|guest (tbc|tba|tbd|\d+)|room (empty|free)|x+|\?+|-+|\.+|_+|\d+)$/;
export function isPlaceholderName(name: string) {
  const text = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  if (!text) return true;
  if (PLACEHOLDER_PHRASE.test(text.replace(/\s+/g, " "))) return true;
  const words = text.replace(/[^a-z0-9?x]+/g, " ").trim();
  if (!words || PLACEHOLDER_PHRASE.test(words) || PLACEHOLDER_WORDS.has(words.replace(/ /g, ""))) return true;
  return words.split(" ").every((word) => PLACEHOLDER_WORDS.has(word) || /^x+$/.test(word) || /^\d+$/.test(word) || /^\?+$/.test(word));
}
/**
 * A placeholder that means "someone will come, the name follows" — "TBC", "to be advised",
 * "Guest TBA" — as against "Empty" or "Vacant", which mean no one (the team, 2026-12-10: a TBC
 * shows the client when the name is due).
 */
const TO_CONFIRM = /\b(tb[cadn]|to be (confirmed|advised|announced|named|defined|determined|decided)|to follow|not (yet )?(known|named|confirmed)|pending|unknown|unnamed|noname)\b/;
export function isToBeConfirmed(name: string) {
  const text = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return isPlaceholderName(name) && TO_CONFIRM.test(text);
}
/** How many days before the hotel's rooming-list deadline a client is asked for a name still "TBC" (the owner, 2026-12-10: "3 days margin"). */
export const NAMES_MARGIN_DAYS = 3;
/** The day a client is asked for names by: the hotel's deadline less our margin. */
export const clientNamesDue = (hotelDeadline: string) => new Date(Date.parse(`${hotelDeadline}T00:00:00Z`) - NAMES_MARGIN_DAYS * 864e5).toISOString().slice(0, 10);

const dayAfter = (key: string) => new Date(Date.parse(`${key}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);

/**
 * The nights a room is left empty on purpose, by the reason on the stay before (the owner,
 * 2026-12-10: they count as done everywhere): after an early check-out, to the end of the booked
 * run or the next stay; after "empty a while", to the next guest's check-in — only once that
 * guest is on the list. Keyed by night ("2028-07-20"), with the reason.
 */
export function leftEmptyNights(
  sold: Set<string>,
  stays: { id: string; checkIn: string; checkOut: string; endReason: string | null; guests: { firstName: string; lastName: string }[]; removed?: boolean }[],
) {
  const empty = new Map<string, "GAP" | "EARLY_DEPARTURE">();
  const live = stays.filter((stay) => !stay.removed);
  for (const stay of live) {
    const reason = stay.endReason;
    if ((reason !== "GAP" && reason !== "EARLY_DEPARTURE") || !sold.has(stay.checkIn) || !stay.guests.some(isNamed)) continue;
    const next = live.filter((other) => other.id !== stay.id && other.checkIn >= stay.checkOut).sort((a, b) => a.checkIn.localeCompare(b.checkIn))[0];
    if (next?.checkIn === stay.checkOut || (reason === "GAP" && !next)) continue;
    const nights: string[] = [];
    let night = stay.checkOut;
    for (; sold.has(night) && (!next || night < next.checkIn); night = dayAfter(night)) nights.push(night);
    // "Empty a while" counts only when the next guest arrives in the same booked run.
    if (reason === "GAP" && night !== next!.checkIn) continue;
    for (const one of nights) empty.set(one, reason);
  }
  return empty;
}

/** A guest who is a person — not "TBC", "Empty" or a blank. */
export const isNamed = (guest: { firstName: string; lastName: string }) => !isPlaceholderName(guestName(guest));
export const namedGuests = <G extends { firstName: string; lastName: string }>(guests: G[]) => guests.filter(isNamed);

/** A stay as kept in a sent version, and as compared with the list now. */
/** A stay as a version keeps it. Why it ends early is kept since 2026-12-11 — older versions do not have it. */
export type StaySnapshot = { stayId: string; slotId: string; checkIn: string; checkOut: string; guests: Guest[]; notes: string | null; endReason?: string | null; hotelNote?: string | null };

/** What changed in a stay since a version, in words — empty when nothing did. */
/** `hotel`: as the hotel sees it — the team's note for the hotel, never the client's own notes (Ami, 2026-12-11). */
export function stayChanges(was: StaySnapshot, now: StaySnapshot, roomLabel: (slotId: string) => string, { hotel = false }: { hotel?: boolean } = {}) {
  const changes: string[] = [];
  const names = (stay: StaySnapshot) => stay.guests.map(guestName).join(", ");
  if (names(was) !== names(now)) changes.push(`guests: ${names(was)} → ${names(now)}`);
  const dates = (stay: StaySnapshot) => formatRange(parseDay(stay.checkIn), parseDay(stay.checkOut));
  if (was.checkIn !== now.checkIn || was.checkOut !== now.checkOut) changes.push(`dates: ${dates(was)} → ${dates(now)}`);
  if (was.slotId !== now.slotId) changes.push(`room: ${roomLabel(was.slotId)} → ${roomLabel(now.slotId)}`);
  // Each guest's arrival — airport, flight, landing time.
  const arriving = (stay: StaySnapshot) => stay.guests.map((guest) => arrivalOf(guest)).filter(Boolean).join("; ");
  if (arriving(was) !== arriving(now)) changes.push(`arriving: ${arriving(was) || "—"} → ${arriving(now) || "—"}`);
  if (hotel) {
    if ((was.hotelNote ?? "") !== (now.hotelNote ?? "")) changes.push(`note: ${was.hotelNote ?? "—"} → ${now.hotelNote ?? "—"}`);
  } else if ((was.notes ?? "") !== (now.notes ?? "")) changes.push(`notes: ${was.notes ?? "—"} → ${now.notes ?? "—"}`);
  // Why the stay ends early (Ami, 2026-12-11) — only once both versions kept it.
  if (was.endReason !== undefined && now.endReason !== undefined && (was.endReason ?? null) !== (now.endReason ?? null)) changes.push("why it ends early");
  const details = (stay: StaySnapshot) => JSON.stringify(stay.guests.map((guest) => roomingExtraFields.map((field) => guest[field.key] ?? "")));
  if (details(was) !== details(now)) changes.push("guest details");
  return changes;
}

/**
 * Whether a room's guests share one bed — a couple in a King — rather than
 * sharing the room in beds of their own (a Double Queen, a Twin, an
 * apartment). The owner, 2026-11-23: "when it's a double room it should have
 * sharing with; when it's a King, leave only one name, but a plus for a
 * partner". Read from the bed configuration ("1 King", "2 Twin"), else the
 * room's name; a room sleeping one never has a partner.
 */
export function sharesOneBed(room: { category: string; bedConfiguration?: string | null; capacity: number; bedrooms?: number | null }) {
  if (room.capacity < 2) return false;
  if (room.bedrooms && room.bedrooms > 1) return false;
  const beds = room.bedConfiguration?.trim().toLowerCase();
  if (beds) {
    const counts = [...beds.matchAll(/(\d+)\s*[x×]?\s*[a-z]/g)].map((m) => Number(m[1]));
    if (counts.length) return counts.reduce((sum, n) => sum + n, 0) === 1;
    if (/\b(twin|two|double queen|double double|queens|doubles)\b/.test(beds)) return false;
    if (/\b(king|queen|matrimonial)\b/.test(beds)) return true;
  }
  // By name, as the owner put it: a "double" is two people sharing; a King (or a single Queen) is a couple's bed.
  const name = room.category.toLowerCase();
  if (/\b(double|twin|two|2 |queen queen|bunk|triple|quad|family|suite|apartment|studio|bedroom)\b/.test(name)) return false;
  return /\b(king|queen|matrimonial)\b/.test(name);
}

/** A stay in a submitted rooming list (doc §6.9): with its property and room in words, as they were then. */
export type SubmittedStay = StaySnapshot & { propertyId: string; property: string; room: string; slotNumber: number };

export type ListChange = { kind: "new" | "changed" | "removed"; property: string; room: string; guests: string; dates: string; detail: string[]; stayId?: string; slotId?: string; checkIn?: string; checkOut?: string };

/**
 * What changed between two submissions of a client's list — or between the
 * last one and the list now: stays added, changed (and how), taken out.
 * Nothing before means everything is new.
 */
export function listChanges(before: SubmittedStay[] | null, now: SubmittedStay[]): ListChange[] {
  const was = new Map((before ?? []).map((stay) => [stay.stayId, stay]));
  const rooms = new Map([...(before ?? []), ...now].map((stay) => [stay.slotId, stay.room]));
  const label = (slotId: string) => rooms.get(slotId) ?? "another room";
  const names = (stay: SubmittedStay) => stay.guests.map(guestName).filter(Boolean).join(", ") || "Nobody named";
  const dates = (stay: SubmittedStay) => formatRange(parseDay(stay.checkIn), parseDay(stay.checkOut));
  const order = (a: SubmittedStay, b: SubmittedStay) => a.property.localeCompare(b.property) || a.slotNumber - b.slotNumber || a.checkIn.localeCompare(b.checkIn);
  const out: ListChange[] = [];
  for (const stay of [...now].sort(order)) {
    const earlier = was.get(stay.stayId);
    const base = { property: stay.property, room: stay.room, guests: names(stay), dates: dates(stay), stayId: stay.stayId, slotId: stay.slotId, checkIn: stay.checkIn, checkOut: stay.checkOut };
    if (!earlier) out.push({ kind: "new", ...base, detail: [] });
    else {
      const detail = stayChanges(earlier, stay, label);
      if (detail.length) out.push({ kind: "changed", ...base, detail });
    }
  }
  const still = new Set(now.map((stay) => stay.stayId));
  for (const stay of [...(before ?? [])].sort(order)) {
    if (!still.has(stay.stayId)) out.push({ kind: "removed", property: stay.property, room: stay.room, guests: names(stay), dates: dates(stay), detail: [], stayId: stay.stayId, slotId: stay.slotId, checkIn: stay.checkIn, checkOut: stay.checkOut });
  }
  return out;
}

/** "3 new, 1 changed, 1 taken out" — or "no changes". */
export function changeCount(changes: ListChange[]) {
  const count = (kind: ListChange["kind"]) => changes.filter((change) => change.kind === kind).length;
  const parts = [count("new") && `${count("new")} new`, count("changed") && `${count("changed")} changed`, count("removed") && `${count("removed")} taken out`].filter(Boolean);
  return parts.length ? parts.join(", ") : "no changes";
}

// --- The rooming lists at a glance, on Operations (doc §6.9, the owner 2026-11-30) ---------------

export type RoomingUrgency = "overdue" | "urgent" | "soon" | null;

/** Days from `today` to `day`, both YYYY-MM-DD; negative once it has passed. */
export const daysFrom = (today: string, day: string) => Math.round((parseDay(day).getTime() - parseDay(today).getTime()) / 86_400_000);

/**
 * How pressing a rooming list still to do is: past the hotel's deadline (or the guests already
 * arriving) — overdue; the deadline within a week or the first guests within two — urgent; the
 * deadline within three weeks or the first guests within a month — soon. Done is never pressing.
 */
export function roomingUrgency({ done, deadline, firstArrival }: { done: boolean; deadline: string | null; firstArrival: string | null }, today: string): RoomingUrgency {
  if (done) return null;
  const toDeadline = deadline ? daysFrom(today, deadline) : null;
  const toArrival = firstArrival ? daysFrom(today, firstArrival) : null;
  if ((toDeadline !== null && toDeadline < 0) || (toArrival !== null && toArrival <= 0)) return "overdue";
  if ((toDeadline !== null && toDeadline <= 7) || (toArrival !== null && toArrival <= 14)) return "urgent";
  if ((toDeadline !== null && toDeadline <= 21) || (toArrival !== null && toArrival <= 30)) return "soon";
  return null;
}

export const urgencyOrder: Record<NonNullable<RoomingUrgency> | "none", number> = { overdue: 0, urgent: 1, soon: 2, none: 3 };
