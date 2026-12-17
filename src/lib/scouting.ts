import type {
  CategoryContractStatus,
  Cleaning,
  GroupColour,
  PlaceCategory,
  PropertyType,
  RateInclusion,
  ScoutingDetail,
  ScoutingStatus,
} from "generated/prisma";

/**
 * The semantic vocabulary the app speaks. Every label a non-technical user
 * reads comes from here, so wording is changed in one place and stays
 * consistent with docs/product-scope.md.
 */

/**
 * The groups of an event's list (doc §3.9, the team 2026-11-17), set by hand.
 * Group headings and the labels anywhere else use these same words.
 */
export const scoutingStatusLabels: Record<ScoutingStatus, string> = {
  CONTRACTED: "Contracted",
  SHORTLISTED: "Shortlisted",
  CONTACTED: "Reached out",
  PROSPECT: "Prospect",
  REJECTED: "Ruled out",
};

/** What each group means, shown as help text rather than assumed. */
export const scoutingStatusHints: Record<ScoutingStatus, string> = {
  CONTRACTED: "Rooms contracted, or about to be. A supplier contract or a contracted room type puts it here on its own.",
  SHORTLISTED: "A serious candidate — worth taking to a client.",
  CONTACTED: "We have reached out and are waiting to hear back.",
  PROSPECT: "On the long list. Nobody has spoken to them yet.",
  REJECTED: "Not for us on this event — kept so we do not scout it again.",
};

/** The board's order, top to bottom. */
export const scoutingStatusOrder: ScoutingStatus[] = ["CONTRACTED", "SHORTLISTED", "CONTACTED", "PROSPECT", "REJECTED"];

export const scoutingStatusColours: Record<ScoutingStatus, string> = {
  CONTRACTED: "#0a7a47",
  SHORTLISTED: "#b07800",
  CONTACTED: "#1d5fa8",
  PROSPECT: "#6b7280",
  REJECTED: "#9a9a9a",
};

/** Out of the running for us on this event: kept on the board, never in stock or offers. */
export const unavailableStatuses: ScoutingStatus[] = ["REJECTED"];

/**
 * The detail beneath the group (doc §3.9). Contact and quote statuses the
 * system works out on its own; the rest only a person knows, and sets.
 */
export type ScoutingDetailShown = ScoutingDetail | "TO_CONTACT" | "QUOTE_REQUESTED" | "QUOTE_RECEIVED" | "QUOTE_EXPIRED" | "COULDNT_HELP" | "CONTRACTED";

export const scoutingDetailLabels: Record<ScoutingDetailShown, string> = {
  CONTRACTED: "Contracted",
  TO_CONTACT: "To be contacted",
  QUOTE_REQUESTED: "Quote requested",
  QUOTE_RECEIVED: "Quote received",
  QUOTE_EXPIRED: "Quote expired",
  COULDNT_HELP: "Couldn't help",
  RATE_TBC: "Rate TBC",
  NO_AVAILABILITY: "No availability",
  OFFICIAL_HOTEL: "Official hotel",
  UNDER_CONSTRUCTION: "Under construction",
};

/** Offered in the status menu, in this order — only what a person knows; the quote statuses are always worked out. */
export const scoutingDetailOrder: ScoutingDetail[] = [
  "RATE_TBC",
  "NO_AVAILABILITY",
  "OFFICIAL_HOTEL",
  "UNDER_CONSTRUCTION",
];

/** Nothing started is left blank on screen, not named (owner, 2026-10-02). */
export const categoryContractStatusLabels: Record<CategoryContractStatus, string> = {
  NOT_STARTED: "",
  IN_NEGOTIATION: "In negotiation",
  IN_CONTRACTING: "In contracting",
  CONTRACTED: "Contracted",
};

export const categoryContractStatusHints: Record<CategoryContractStatus, string> = {
  NOT_STARTED: "Nothing started with the hotel on this room type yet.",
  IN_NEGOTIATION: "Talking terms with the supplier.",
  IN_CONTRACTING: "Terms agreed, paperwork in progress.",
  CONTRACTED: "Signed with the hotel for this room type.",
};

export const categoryContractStatusOrder: CategoryContractStatus[] = [
  "NOT_STARTED",
  "IN_NEGOTIATION",
  "IN_CONTRACTING",
  "CONTRACTED",
];

/** What a room category's rate can include (doc §3.9), in the order offered. */
export const rateInclusionLabels: Record<RateInclusion, string> = {
  BREAKFAST: "Breakfast",
  WIFI: "Wi-Fi",
  TAXES: "Taxes",
  PARKING: "Parking",
};

export const rateInclusionOrder: RateInclusion[] = ["BREAKFAST", "WIFI", "TAXES", "PARKING"];

/** How often the room is cleaned, when the rate includes cleaning (doc §3.9). */
export const cleaningLabels: Record<Cleaning, string> = {
  DAILY: "Daily",
  WEEKLY: "Weekly",
  OTHER: "Other",
};

export const cleaningOrder: Cleaning[] = ["DAILY", "WEEKLY", "OTHER"];

/** "Weekly cleaning", or "Cleaning: every 3 days" for the words given. */
export function describeCleaning(cleaning: Cleaning | null, other: string | null) {
  if (!cleaning) return null;
  if (cleaning === "OTHER") return other?.trim() ? `Cleaning: ${other.trim()}` : "Cleaning";
  return `${cleaningLabels[cleaning]} cleaning`;
}

/**
 * "Breakfast, Wi-Fi, Weekly cleaning, TOT & TMD" — the ticked items, then
 * cleaning if included, then anything said in words.
 */
export function describeRateIncludes(
  list: RateInclusion[],
  other: string | null,
  cleaning: Cleaning | null = null,
  cleaningOther: string | null = null,
) {
  const items = rateInclusionOrder.filter((item) => list.includes(item)).map((item) => rateInclusionLabels[item]);
  const clean = describeCleaning(cleaning, cleaningOther);
  if (clean) items.push(clean);
  if (other?.trim()) items.push(other.trim());
  return items.length ? items.join(", ") : null;
}

export const propertyTypeLabels: Record<PropertyType, string> = {
  HOTEL: "Hotel",
  APARTMENT: "Apartment (to sort)",
  FURNISHED_APARTMENT: "Furnished apartment",
  UNFURNISHED_APARTMENT: "Unfurnished apartment",
  GUEST_HOUSE: "Guest house",
  INDIVIDUAL_HOME: "Individual home",
  RESORT_LODGE: "Resort",
  APARTHOTEL: "Aparthotel",
  MOTEL: "Motel",
  HOSTEL: "Hostel",
  BED_AND_BREAKFAST: "Bed & breakfast",
  EXTENDED_STAY: "Extended stay",
  STUDENT_HOUSING: "Student housing",
  OTHER: "Other",
};

/** In the order offered in a form. */
export const propertyTypeOrder: PropertyType[] = [
  "HOTEL",
  "APARTHOTEL",
  "FURNISHED_APARTMENT",
  "UNFURNISHED_APARTMENT",
  "GUEST_HOUSE",
  "INDIVIDUAL_HOME",
  "RESORT_LODGE",
  "MOTEL",
  "EXTENDED_STAY",
  "STUDENT_HOUSING",
  "HOSTEL",
  "BED_AND_BREAKFAST",
  "OTHER",
  // Last: only for the ones not sorted yet.
  "APARTMENT",
];

/**
 * How a type behaves (doc §3.1–§3.3): a hotel has rooms with beds and stars,
 * an apartment has units with bedrooms and no stars, and the mixed kinds —
 * aparthotel, extended stay — have units but are star-rated and run like a
 * hotel. Every screen asks this, never the type itself.
 */
export type PropertyKind = "hotel" | "apartment" | "mixed";
export function propertyKind(type: PropertyType): PropertyKind {
  if (
    type === "APARTMENT" ||
    type === "FURNISHED_APARTMENT" ||
    type === "UNFURNISHED_APARTMENT" ||
    type === "INDIVIDUAL_HOME" ||
    type === "STUDENT_HOUSING"
  )
    return "apartment";
  if (type === "APARTHOTEL" || type === "EXTENDED_STAY") return "mixed";
  return "hotel";
}
export const isHotelLike = (type: PropertyType) => propertyKind(type) === "hotel";
export const isApartmentLike = (type: PropertyType) => propertyKind(type) === "apartment";
/** Resorts have their own layer on the map (the owner, 2026-12-17, for Alpes 2030), apart from Hotels. */
export const isResort = (type: PropertyType) => type === "RESORT_LODGE";

/**
 * The places guests need to reach (doc §3.7). Venue first: it is the one every
 * event has, and the one the scouting list measures distance to.
 */
export const placeCategoryOrder: PlaceCategory[] = [
  "VENUE",
  "TRAIN_STATION",
  "AIRPORT",
  "OTHER",
];

export const placeCategoryLabels: Record<PlaceCategory, string> = {
  VENUE: "Venue",
  TRAIN_STATION: "Train station",
  AIRPORT: "Airport",
  OTHER: "Other",
};

/** Plural forms, for the headings a list of them sits under. */
export const placeCategoryPlurals: Record<PlaceCategory, string> = {
  VENUE: "Venues",
  TRAIN_STATION: "Train stations",
  AIRPORT: "Airports",
  OTHER: "Other places",
};

/** What each one is for, so nobody has to guess what belongs where. */
export const placeCategoryHints: Record<PlaceCategory, string> = {
  VENUE: "Where the event happens — a stadium, an arena, the IBC. Distance to the nearest one is on the scouting list.",
  TRAIN_STATION: "Record the lines serving it — a client asks which ones.",
  AIRPORT: "Where guests fly in.",
  OTHER: "Anything else guests need to get to.",
};

/**
 * A property is the same property regardless of case or stray whitespace —
 * "Hotel Carmel", "hotel carmel" and " Hotel Carmel " all name one place.
 * Used to catch a duplicate before it is ever saved (doc §3.1).
 */
export function normalizePropertyName(name: string) {
  return name.trim().toLowerCase();
}

/**
 * Great-circle distance in kilometres. Used for distance-to-venue, which is
 * derived from coordinates rather than stored (doc §3.1).
 */
export function distanceKm(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(to.latitude - from.latitude);
  const dLon = toRad(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from.latitude)) *
      Math.cos(toRad(to.latitude)) *
      Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

type Located = { latitude: number; longitude: number };

/**
 * The venue a property is closest to, and how far. An event can have several
 * (doc §3.7), so "distance to venue" has to say *which* venue, or the number
 * means nothing.
 */
export function nearestPlace<T extends Located & { name: string }>(
  from: Located | null,
  places: T[],
): { place: T; km: number } | null {
  if (!from || places.length === 0) return null;

  return places
    .map((place) => ({ place, km: distanceKm(from, place) }))
    .sort((a, b) => a.km - b.km)[0]!;
}

type CategoryLike = {
  unitCount: number;
  indicativePriceCents: number | null;
  currency: string;
};

/** Total rooms/units across a property's categories. */
export function totalUnits(categories: { unitCount: number }[]): number {
  return categories.reduce((sum, category) => sum + category.unitCount, 0);
}

// --- Groups on the Properties tab (doc §3.9) ---------------------------------

/** The group palette: each colour legible as text on the page and as a bar. */
export const groupColours: Record<GroupColour, { label: string; hex: string }> = {
  PURPLE: { label: "Purple", hex: "#8b5cf6" },
  BLUE: { label: "Blue", hex: "#3b82f6" },
  TEAL: { label: "Teal", hex: "#0d9488" },
  GREEN: { label: "Green", hex: "#16a34a" },
  LIME: { label: "Lime", hex: "#65a30d" },
  YELLOW: { label: "Yellow", hex: "#ca8a04" },
  ORANGE: { label: "Orange", hex: "#ea580c" },
  RED: { label: "Red", hex: "#dc2626" },
  PINK: { label: "Pink", hex: "#db2777" },
  GREY: { label: "Grey", hex: "#6b7280" },
};

export const groupColourOrder = Object.keys(groupColours) as GroupColour[];

/**
 * The places distances are measured to (doc §3.7): those on a layer that says
 * so — or, for a place on no layer, a venue — and, with none such, every place.
 */
export function measuredPlaces<T extends { category?: string; layer?: { measured: boolean } | null; measured?: boolean }>(places: T[]): T[] {
  const counted = places.filter((place) => place.measured ?? (place.layer ? place.layer.measured : place.category === "VENUE"));
  return counted.length ? counted : places;
}
