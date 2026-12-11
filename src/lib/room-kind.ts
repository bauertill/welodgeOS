/**
 * What a room type is (doc §3.9): rooms, parking spaces (Ami, 2026-12-10) or meeting rooms
 * (Ami, 2026-12-11). Only rooms are slept in: parking and meeting rooms are quoted, bought and
 * sold like rooms, but never counted as rooms and never on a rooming list with guests.
 */
export type RoomKind = "ROOM" | "PARKING" | "MEETING_ROOM";

export const roomKinds: { value: RoomKind; label: string }[] = [
  { value: "ROOM", label: "Rooms" },
  { value: "PARKING", label: "Parking spaces" },
  { value: "MEETING_ROOM", label: "Meeting room / event space" },
];

/** "room"/"rooms", "space"/"spaces", "meeting room"/"meeting rooms". */
export function unitWords(kind: RoomKind | undefined): [string, string] {
  if (kind === "PARKING") return ["space", "spaces"];
  if (kind === "MEETING_ROOM") return ["meeting room", "meeting rooms"];
  return ["room", "rooms"];
}

/** A first guess from the name, for a room type entered before it had a kind. */
export const guessKind = (name: string): RoomKind => (/parking/i.test(name) ? "PARKING" : /meeting room|event space|conference/i.test(name) ? "MEETING_ROOM" : "ROOM");

/** A room type the hotel gives out as any of its rooms — the actual type is known later (Ami, 2026-12-11). */
export const isRunOfHouse = (name: string) => /run of (the )?house|\bROH\b/i.test(name);
