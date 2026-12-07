import { z } from "zod";

/**
 * A property's factsheet for guests (doc §3.10): what OS knows about the
 * property (the base, read fresh each time) and what the team changed on it
 * (the content, saved on the property) — put together here, in one place, for
 * the page guests open, its PDF and the editor's live preview alike.
 */

export type FactsheetPhoto = { id: string; src: string; caption: string | null; categoryId: string | null };

/** Everything the factsheet can be made from, read from the property. Never a rate. */
export type FactsheetBase = {
  name: string;
  apartments: boolean;
  stars: number | null;
  /** "4175 Admiralty Way, Marina del Rey" */
  address: string | null;
  /** "Los Angeles" — the small line above the name. */
  place: string | null;
  /** The words about it on its latest rate card, if any. */
  description: string | null;
  totalRooms: number | null;
  /** Check-in, check-out, breakfast… as the team wrote them. */
  facts: { label: string; value: string }[];
  amenities: string[];
  rooms: { id: string; name: string; facts: string[] }[];
  photos: FactsheetPhoto[];
  /** The places "Getting around" lists, with the drive from Google where it answered. */
  nearby: { id: string; name: string; km: number; minutes: number | null }[];
  /** Every place of the event the team can tick for it, nearest first, as the crow flies. */
  places: { id: string; name: string; km: number }[];
  mapUrl: string | null;
};

const text = (max: number) => z.string().max(max).optional();
/** How many places fit on "Getting around". */
export const MAX_PLACES = 6;

/** What the team changed. Anything left out is OS's own. */
export const factsheetContent = z.object({
  title: text(120),
  subtitle: text(200),
  intro: text(1200),
  /** "What's included", one line each; left out, the amenities and the property's details. */
  highlights: z.array(z.string().max(80)).max(16).optional(),
  closing: text(120),
  coverPhotoId: z.string().optional(),
  /** The three photos beside "The stay". */
  galleryPhotoIds: z.array(z.string()).max(3).optional(),
  /** The photo beside "Getting around". */
  nearbyPhotoId: z.string().optional(),
  /** The places "Getting around" lists, ticked by the team (2026-12-04); none, the nearest few. */
  nearbyPlaceIds: z.array(z.string()).max(MAX_PLACES).optional(),
  /** Per room type: shown or not, a line about it, its two photos. */
  rooms: z
    .record(
      z.string(),
      z.object({ hidden: z.boolean().optional(), text: text(400), photoIds: z.array(z.string()).max(2).optional() }),
    )
    .optional(),
});
export type FactsheetContent = z.infer<typeof factsheetContent>;

/** How many lines fit on "The stay" without crowding it — the editor says when there are more. */
export const MAX_HIGHLIGHTS = 12;
export const DEFAULT_CLOSING = "We look forward to welcoming you.";

/** What OS would put under "What's included" by itself. */
export function defaultHighlights(base: FactsheetBase) {
  const said = new Set(base.amenities.map((amenity) => amenity.toLowerCase()));
  const extra = base.facts
    .filter((fact) => !["Check-in", "Check-out"].includes(fact.label))
    .map((fact) => `${fact.label}: ${fact.value}`)
    .filter((line) => !said.has(line.toLowerCase()));
  return [...base.amenities, ...extra].slice(0, MAX_HIGHLIGHTS);
}

/** The factsheet as it is shown: the team's changes over OS's own. */
export function resolveFactsheet(base: FactsheetBase, content: FactsheetContent | null) {
  const edit = content ?? {};
  const byId = new Map(base.photos.map((photo) => [photo.id, photo]));
  const pick = (ids: string[] | undefined) => (ids ?? []).map((id) => byId.get(id)).filter((photo): photo is FactsheetPhoto => Boolean(photo));
  const filled = (value: string | undefined) => (value?.trim() ? value.trim() : undefined);

  const cover = (edit.coverPhotoId && byId.get(edit.coverPhotoId)) || base.photos[0] || null;
  // Photos tagged with a room type belong to its own page, unless the team put them elsewhere.
  const tagged = new Set(base.photos.filter((photo) => photo.categoryId).map((photo) => photo.id));
  const loose = base.photos.filter((photo) => photo.id !== cover?.id && !tagged.has(photo.id));
  const chosenGallery = pick(edit.galleryPhotoIds);
  const gallery = chosenGallery.length ? chosenGallery : (loose.length ? loose : base.photos.filter((photo) => photo.id !== cover?.id)).slice(0, 3);

  const rooms = base.rooms
    .map((room) => {
      const own = edit.rooms?.[room.id];
      const chosen = pick(own?.photoIds);
      return {
        ...room,
        hidden: Boolean(own?.hidden),
        text: filled(own?.text) ?? null,
        photos: chosen.length ? chosen : base.photos.filter((photo) => photo.categoryId === room.id).slice(0, 2),
      };
    })
    .filter((room) => !room.hidden);

  const used = new Set([cover?.id, ...gallery.map((photo) => photo.id)]);
  const nearbyPhoto =
    (edit.nearbyPhotoId && byId.get(edit.nearbyPhotoId)) || base.photos.find((photo) => !used.has(photo.id) && !tagged.has(photo.id)) || gallery.at(-1) || cover;

  return {
    title: filled(edit.title) ?? base.name,
    subtitle: filled(edit.subtitle) ?? (base.apartments && base.totalRooms ? `${base.totalRooms} apartments${base.address ? ` · ${base.address}` : ""}` : base.address),
    place: base.place,
    address: base.address,
    intro: filled(edit.intro) ?? base.description,
    stars: base.stars,
    apartments: base.apartments,
    cover,
    gallery,
    times: base.facts.filter((fact) => ["Check-in", "Check-out"].includes(fact.label)),
    highlights: (edit.highlights ?? defaultHighlights(base)).map((line) => line.trim()).filter(Boolean).slice(0, MAX_HIGHLIGHTS),
    rooms,
    // Ticked in the editor: the drive shows once saved; until then, as the crow flies.
    nearby: edit.nearbyPlaceIds?.length
      ? edit.nearbyPlaceIds
          .map((id) => base.nearby.find((place) => place.id === id) ?? (() => { const place = base.places.find((one) => one.id === id); return place ? { ...place, minutes: null } : null; })())
          .filter((place): place is FactsheetBase["nearby"][number] => Boolean(place))
          .sort((a, b) => (a.minutes ?? Infinity) - (b.minutes ?? Infinity) || a.km - b.km)
      : base.nearby,
    nearbyPhoto: nearbyPhoto ?? null,
    mapUrl: base.mapUrl,
    closing: filled(edit.closing) ?? DEFAULT_CLOSING,
  };
}
export type ResolvedFactsheet = ReturnType<typeof resolveFactsheet>;
