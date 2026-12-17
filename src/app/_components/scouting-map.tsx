"use client";

import {
  AdvancedMarker,
  APIProvider,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from "@vis.gl/react-google-maps";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PlaceCategory, PropertyType, ScoutingStatus } from "generated/prisma";

import { env } from "~/env";
import { formatDay } from "~/lib/format";
import { placeIcon } from "~/lib/place-icons";
import { isApartmentLike, isResort, placeCategoryLabels, scoutingStatusLabels } from "~/lib/scouting";
import { AddPropertyForm } from "~/app/_components/add-property-on-map";
import { AddressSearch } from "~/app/_components/address-search";
import { LayersPanel } from "~/app/_components/map-layers";
import { TravelTimes } from "~/app/_components/travel-times";
import { api } from "~/trpc/react";

export type MapPin = {
  id: string;
  /** The property itself, which is what availability and travel times are for. */
  propertyId: string;
  name: string;
  latitude: number;
  longitude: number;
  /**
   * Only set where the map is scoped to one event. The property library's own
   * map leaves it out: a property can be on several events' lists at once with
   * a different status on each, so there is no one status to paint it with
   * (doc §3.5).
   */
  status?: ScoutingStatus;
  stars?: number | null;
  /** Hotel and aparthotel a bed, apartment a house (2026-10-13). */
  type?: PropertyType;
  subtitle: string;
  href: string;
  address?: string | null;
};

declare global {
  interface Window {
    /** Google calls this when it rejects the key (see `keyRefused` below). */
    gm_authFailure?: () => void;
  }
}

/** A place guests need to get to, drawn alongside the properties (doc §3.7). */
export type MapPlace = {
  id: string;
  name: string;
  category: PlaceCategory;
  lines: string | null;
  latitude: number;
  longitude: number;
  /** Its map layer (doc §3.7): which, its colour, and whether distances are measured to it. */
  layerId?: string | null;
  color?: string | null;
  measured?: boolean;
  /** For its icon: its layer's name and its notes, where the sport is often said. */
  layerName?: string | null;
  notes?: string | null;
  address?: string | null;
  /** A research hotel's stars — drawn in its stars' colour, as our hotels are. */
  stars?: number | null;
};

/** A layer of the event's map (doc §3.7): its places shown or hidden together. */
export type MapLayer = { id: string; name: string; color: string; measured: boolean; groupedWith?: string | null };

/** Google's own public transport — every metro, rail and bus line with its stations — on or off. */
function TransitLayer({ on }: { on: boolean }) {
  const map = useMap();
  const maps = useMapsLibrary("maps");
  useEffect(() => {
    if (!map || !maps || !on) return;
    const layer = new maps.TransitLayer();
    layer.setMap(map);
    return () => layer.setMap(null);
  }, [map, maps, on]);
  return null;
}

/**
 * What shows on the map (doc §3.7), as in Google My Maps: each layer, our
 * properties and public transport, ticked on or off — remembered per event in
 * this browser. Public transport starts off.
 */
function useShown(eventId: string | undefined, layers: MapLayer[]) {
  const key = `welodge:map-layers:${eventId ?? "none"}`;
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) setHidden(JSON.parse(raw) as string[]);
    } catch {
      // Storage off: everything shows.
    }
  }, [key]);
  const save = (next: string[]) => {
    setHidden(next);
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // As above.
    }
  };
  const ids = [...layers.map((layer) => layer.id), "contracted", "hotels", "resorts", "apartments"];
  return {
    isShown: (id: string) => (id === "transit" ? hidden.includes("transit:on") : !hidden.includes(id)),
    toggle: (id: string) =>
      id === "transit"
        ? save(hidden.includes("transit:on") ? hidden.filter((one) => one !== "transit:on") : [...hidden, "transit:on"])
        : save(hidden.includes(id) ? hidden.filter((one) => one !== id) : [...hidden, id]),
    showAll: () => save(["transit:on"]),
    hideAll: () => save(ids),
  };
}

/** What the map needs of §5.3's availability figures, per room category. */
export type MapAvailability = {
  propertyId: string;
  categoryId: string;
  categoryName: string;
  from: Date;
  to: Date;
  slots: number;
  offerable: number;
  genuinelyFree: number;
};

type Point = { lat: number; lng: number };

const pinColors: Record<ScoutingStatus, string> = {
  PROSPECT: "#8a8a8a",
  CONTACTED: "#614fc9",
  SHORTLISTED: "#ab6ce2",
  REJECTED: "#db4b68",
  CONTRACTED: "#12b878",
};

/** What a pin with no status is drawn in. */
const NEUTRAL_PIN = "#614fc9";

/**
 * A property's colour on the map (doc §3.7, 2026-10-13): apartments purple;
 * hotels and aparthotels by their stars — five black, four blue, three green,
 * two or fewer yellow, unknown grey.
 */
export const propertyColor = (pin: { type?: PropertyType; stars?: number | null }) =>
  pin.type && isApartmentLike(pin.type)
    ? "#8f5bd6"
    : !pin.stars
      ? "#8a8a8a"
      : pin.stars >= 5
        ? "#1d1d1f"
        : pin.stars === 4
          ? "#1d5fa8"
          : pin.stars === 3
            ? "#0a7a47"
            : "#e5a400";

const pinColor = (status?: ScoutingStatus) =>
  status ? pinColors[status] : NEUTRAL_PIN;

/**
 * Advanced markers need a map ID. Google's demo ID works without any setup;
 * a map ID of our own only matters once the map is styled (doc §3.8).
 */
const mapId = env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID ?? "DEMO_MAP_ID";

/** Most of the screen, never less than it was (the owner, 2026-11-25: "make the map height more"). */
const MAP_HEIGHT = "max(32rem, 78vh)";

/**
 * Properties are what this map is *for*, so they are drawn larger than the
 * places of interest around them and sit above them. Google's own labels
 * compete for attention at every zoom; a property has to win that (doc §3.8).
 */
function Marker({
  color,
  place = false,
  selected = false,
}: {
  color: string;
  place?: boolean;
  selected?: boolean;
}) {
  const size = place ? 16 : 20;
  return (
    <span
      style={{
        display: "block",
        width: size,
        height: size,
        borderRadius: place ? 4 : "50%",
        background: color,
        border: `${place ? 2.5 : 3}px solid #fff`,
        boxShadow: selected
          ? `0 0 0 4px ${color}55, 0 2px 6px rgba(0,0,0,.4)`
          : "0 1px 4px rgba(0,0,0,.35)",
        // Centre the marker on the point rather than hanging it above.
        transform: `translateY(50%) scale(${selected ? 1.25 : 1})`,
        transition: "transform .12s ease",
      }}
    />
  );
}

/** Keeps every pin in frame, including when the filters change the set. */
/** Takes the map to an address looked up in its search box, close in. */
function PanTo({ point }: { point: Point | null }) {
  const map = useMap();
  useEffect(() => {
    if (!map || !point) return;
    map.panTo(point);
    map.setZoom(16);
  }, [map, point]);
  return null;
}

/**
 * Frames the map around its points — when it first has them, and when what is being looked at
 * changes (a place searched around, places found, an address searched): `fitKey`. Not when the
 * same points come back from a refresh or a pin is moved, which zoomed the map out from under
 * whoever was working on it (the owner, 2026-12-17: "every so often the map zooms you out").
 */
function FitBounds({ points, fitKey }: { points: Point[]; fitKey: string }) {
  const map = useMap();
  const latest = useRef(points);
  latest.current = points;

  useEffect(() => {
    const points = latest.current;
    if (!map || points.length === 0) return;
    if (points.length === 1) {
      map.setCenter(points[0]!);
      map.setZoom(13);
      return;
    }
    const lats = points.map((point) => point.lat);
    const lngs = points.map((point) => point.lng);
    map.fitBounds(
      {
        north: Math.max(...lats),
        south: Math.min(...lats),
        east: Math.max(...lngs),
        west: Math.min(...lngs),
      },
      40,
    );
  }, [map, fitKey]);

  return null;
}

/** The notice that stands in for the map when it cannot be drawn. */
function MapNotice({ children }: { children: React.ReactNode }) {
  return (
    <div className="border-ink-200/60 text-ink-500 flex h-[32rem] items-center justify-center rounded-xl border bg-white px-6 text-center text-sm font-light">
      {children}
    </div>
  );
}

function PanelHeading({ children }: { children: React.ReactNode }) {
  return (
    <h4 className="text-ink-500 mb-2 text-[11px] font-medium tracking-wider uppercase">
      {children}
    </h4>
  );
}

/**
 * What we can still offer here, per room category — the conservative figure of
 * §5.3: whole rooms free on every night of the window, with blocks counted as
 * taken. A property we have not contracted has nothing held, which is a
 * different thing from having none left.
 */
function RoomsAvailable({ rows }: { rows: MapAvailability[] }) {
  if (rows.length === 0) {
    return (
      <p className="text-ink-500 text-xs font-light">
        Not contracted yet — nothing held here.
      </p>
    );
  }

  return (
    <ul className="space-y-2">
      {rows.map((row) => (
        <li key={row.categoryId}>
          <div className="text-ink-900 text-[13px] font-light">
            <span className="font-medium">{row.genuinelyFree}</span> of{" "}
            {row.slots} free
            <span className="text-ink-500">
              {" "}
              every night {formatDay(row.from)} – {formatDay(row.to)}
            </span>
          </div>
          <div className="text-ink-500 text-[11px] font-light">
            {row.categoryName}
            {row.offerable > row.genuinelyFree && (
              <> · up to {row.offerable} if blocks lapse</>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Where a pin is, in words (the owner, 2026-12-01: "when we click on an item on the map it should
 * show us the address"): its own address when it has one, else the street address at its point on
 * the map, looked up — a place drawn from Google My Maps often comes with none.
 */
function Address({ known, latitude, longitude }: { known?: string | null; latitude: number; longitude: number }) {
  const lookup = api.scouting.addressAt.useQuery({ latitude, longitude }, { enabled: !known?.trim(), staleTime: Infinity, retry: false });
  const address = known?.trim() || lookup.data?.address;
  if (!address) return lookup.isLoading ? <p className="text-ink-500 mt-1 text-xs font-light">Finding the address…</p> : null;
  return (
    <a
      href={`https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`}
      target="_blank"
      rel="noreferrer"
      className="text-ink-700 hover:text-brand-700 mt-1 block text-[13px] font-light hover:underline"
      title="Open in Google Maps"
    >
      {address}
      {!known?.trim() && <span className="text-ink-500 text-[11px]"> · from the map</span>}
    </a>
  );
}

/** The panel beside the map: what this pin actually is, and what it is worth. */
function SidePanel({
  pin,
  place,
  places,
  availability,
  eventId,
  layers = [],
  onClose,
  moving = null,
  onMoveStart,
  onMoveEnd,
}: {
  moving?: { latitude: number; longitude: number } | null;
  onMoveStart?: () => void;
  onMoveEnd?: () => void;
  pin?: MapPin;
  place?: MapPlace;
  places: MapPlace[];
  layers?: MapLayer[];
  availability: MapAvailability[];
  eventId?: string;
  onClose: () => void;
}) {
  return (
    <aside className="border-ink-200/60 flex h-[20rem] w-full flex-col overflow-y-auto border-t bg-white p-4 md:h-[max(32rem,78vh)] md:w-80 md:shrink-0 md:border-t-0 md:border-l">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-ink-900 text-[15px] font-normal">
            {pin?.name ?? place?.name}
          </h3>
          <p className="text-ink-500 text-xs font-light">
            {pin
              ? [pin.subtitle, pin.stars ? `${pin.stars}-star` : null]
                  .filter(Boolean)
                  .join(" · ")
              : place && (place.stars ? `${place.stars}★ hotel · on the map only` : placeCategoryLabels[place.category])}
          </p>
          {(pin ?? place) && (
            <Address key={(pin ?? place)!.id} known={pin?.address ?? place?.address} latitude={(pin ?? place)!.latitude} longitude={(pin ?? place)!.longitude} />
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="text-ink-500 hover:text-ink-900 -mt-1 px-1 text-lg leading-none"
        >
          ×
        </button>
      </div>

      {pin && (
        <>
          {pin.status && (
            <p
              className="mt-1 text-[13px] font-light"
              style={{ color: pinColor(pin.status) }}
            >
              {scoutingStatusLabels[pin.status]}
            </p>
          )}

          <Link
            href={pin.href}
            className="text-brand-700 mt-1 text-[13px] font-light underline"
          >
            Open →
          </Link>

          {onMoveStart && onMoveEnd && (
            <MovePoint key={`move-${pin.id}`} point={{ kind: "property", id: pin.propertyId, latitude: pin.latitude, longitude: pin.longitude }} moving={moving} onStart={onMoveStart} onEnd={onMoveEnd} />
          )}
          {eventId && <ContactTaskBox key={pin.propertyId} propertyId={pin.propertyId} eventId={eventId} />}
          {eventId && <RemoveProperty key={`remove-${pin.id}`} pin={pin} layers={layers} onDone={onClose} />}

          <div className="mt-5">
            <PanelHeading>Rooms still available</PanelHeading>
            <RoomsAvailable
              rows={availability.filter(
                (row) => row.propertyId === pin.propertyId,
              )}
            />
          </div>

          <div className="mt-5">
            <PanelHeading>Getting there</PanelHeading>
            {eventId ? (
              <TravelTimes
                propertyId={pin.propertyId}
                eventId={eventId}
                places={places}
              />
            ) : (
              <p className="text-ink-500 text-xs font-light">
                Travel times are shown on an event&rsquo;s own map, where the
                places of interest live.
              </p>
            )}
          </div>
        </>
      )}

      {place && (
        <div className="mt-4">
          {eventId && layers.length > 0 ? <MoveToLayer key={`layer-${place.id}`} place={place} layers={layers} /> : place.layerName && <p className="text-ink-500 -mt-3 mb-2 text-xs font-light">On the {place.layerName} layer</p>}
          {place.notes && <p className="text-ink-700 mb-3 text-[13px] font-light whitespace-pre-line">{place.notes}</p>}
          {eventId && onMoveStart && onMoveEnd && (
            <div className="-mt-1 mb-3">
              <MovePoint key={`move-${place.id}`} point={{ kind: "place", id: place.id, latitude: place.latitude, longitude: place.longitude }} moving={moving} onStart={onMoveStart} onEnd={onMoveEnd} />
            </div>
          )}
          {eventId && <PlaceToBoard key={`board-${place.id}`} place={place} onDone={onClose} />}
          {eventId && <RemovePoint key={`remove-${place.id}`} place={place} onDone={onClose} />}
          {place.lines ? (
            <>
              <PanelHeading>Lines</PanelHeading>
              <p className="text-ink-900 text-[13px] font-light">
                {place.lines}
              </p>
            </>
          ) : (
            <p className="text-ink-500 text-xs font-light">
              Open a property to see how long it takes to get here.
            </p>
          )}
        </div>
      )}
    </aside>
  );
}

/** A point taken off the map, from its panel — after asking. */
/** The right-click menu on the map: a property's options, or adding something where it was clicked. */
function MapMenu({
  menu,
  pin,
  place,
  canAdd,
  onDetails,
  onMove,
  onAdd,
  onClose,
}: {
  menu: { x: number; y: number; point?: { latitude: number; longitude: number } };
  pin?: MapPin;
  place?: MapPlace;
  canAdd: boolean;
  onDetails: (point: MapPin | MapPlace) => void;
  onMove: (point: MapPin | MapPlace) => void;
  onAdd: (point: { latitude: number; longitude: number }) => void;
  onClose: () => void;
}) {
  const item = "hover:bg-ink-50 text-ink-900 block w-full px-3.5 py-2 text-left text-[13px]";
  const run = (action: () => void) => () => {
    action();
    onClose();
  };
  const point = menu.point;
  if (!pin && !place && !(point && canAdd)) return null;
  return (
    <div id="map-menu" role="menu" className="border-ink-200/60 absolute z-30 w-48 overflow-hidden rounded-lg border bg-white py-1 shadow-xl" style={{ left: menu.x, top: menu.y }} onContextMenu={(event) => event.preventDefault()}>
      {pin ? (
        <>
          <p className="text-ink-500 truncate px-3.5 pt-1 pb-1.5 text-[11px] font-medium tracking-wider uppercase">{pin.name}</p>
          <button type="button" role="menuitem" className={item} onClick={run(() => onDetails(pin))}>
            Show details
          </button>
          <button type="button" role="menuitem" className={item} onClick={run(() => onMove(pin))}>
            ✥ Move on the map
          </button>
          <Link href={pin.href} role="menuitem" className={item} onClick={onClose}>
            Open the property →
          </Link>
        </>
      ) : place ? (
        <>
          <p className="text-ink-500 truncate px-3.5 pt-1 pb-1.5 text-[11px] font-medium tracking-wider uppercase">{place.name}</p>
          <button type="button" role="menuitem" className={item} onClick={run(() => onDetails(place))}>
            Show details
          </button>
          <button type="button" role="menuitem" className={item} onClick={run(() => onMove(place))}>
            ✥ Move on the map
          </button>
        </>
      ) : (
        point && (
          <button type="button" role="menuitem" className={item} onClick={run(() => onAdd(point))}>
            ＋ Add to the map here
          </button>
        )
      )}
    </div>
  );
}

/**
 * Moving a property or a place (a venue, a station…) on the map: drag its pin, or click where it
 * is, then save. A property's is its own position, on every map; a place is this event's.
 */
function MovePoint({
  point,
  moving,
  onStart,
  onEnd,
}: {
  point: { kind: "property"; id: string; latitude: number; longitude: number } | { kind: "place"; id: string; latitude: number; longitude: number };
  moving: { latitude: number; longitude: number } | null;
  onStart: () => void;
  onEnd: () => void;
}) {
  const utils = api.useUtils();
  const router = useRouter();
  const done = {
    onSuccess: async () => {
      await utils.invalidate();
      // Places come with the page (the event's places of interest), so it is read again.
      router.refresh();
      onEnd();
    },
  };
  const saveProperty = api.property.patch.useMutation(done);
  const savePlace = api.place.setPosition.useMutation(done);
  const save = point.kind === "property" ? saveProperty : savePlace;
  if (!moving)
    return (
      <button type="button" onClick={onStart} className="text-brand-700 mt-3 self-start text-[13px] font-medium hover:underline">
        ✥ Move on the map
      </button>
    );
  const moved = Math.abs(moving.latitude - point.latitude) > 1e-7 || Math.abs(moving.longitude - point.longitude) > 1e-7;
  return (
    <div className="bg-brand-50 mt-3 rounded-lg p-3 text-[13px]">
      <p className="text-ink-900 font-medium">Drag the pin to where the {point.kind === "property" ? "property" : "place"} is, or click on the map there.</p>
      <p className="text-ink-500 mt-0.5 text-xs font-light">Zoom in for precision. The address stays as it is.</p>
      {save.error && <p className="mt-1 text-xs text-[#c03654]">{save.error.message}</p>}
      <div className="mt-2 flex items-center gap-3">
        <button
          type="button"
          disabled={!moved || save.isPending}
          onClick={() => save.mutate({ id: point.id, latitude: moving.latitude, longitude: moving.longitude })}
          className="bg-brand-400 hover:bg-brand-500 rounded-full px-3 py-1 font-medium text-white disabled:opacity-50"
        >
          {save.isPending ? "Saving…" : "Save position"}
        </button>
        <button type="button" onClick={onEnd} className="text-ink-500 hover:underline">
          Cancel
        </button>
      </div>
    </div>
  );
}

function RemovePoint({ place, onDone }: { place: MapPlace; onDone: () => void }) {
  const router = useRouter();
  const utils = api.useUtils();
  const remove = api.place.remove.useMutation({
    onSuccess: () => {
      void utils.invalidate();
      router.refresh();
      onDone();
    },
  });
  return (
    <div className="mb-3">
      <button
        type="button"
        disabled={remove.isPending}
        onClick={() => window.confirm(`Remove "${place.name}" from the map?`) && remove.mutate({ id: place.id })}
        className="text-xs font-light text-[#c03654] hover:underline"
      >
        {remove.isPending ? "Removing…" : "Remove from the map"}
      </button>
      {remove.error && <p className="text-xs text-[#c03654]">{remove.error.message}</p>}
    </div>
  );
}

/**
 * A property taken off the event's board from its pin (the owner, 2026-11-24):
 * kept on the map as a point on a layer chosen, or off the map too. The
 * property stays in our library.
 */
function RemoveProperty({ pin, layers, onDone }: { pin: MapPin; layers: MapLayer[]; onDone: () => void }) {
  const router = useRouter();
  const utils = api.useUtils();
  const [open, setOpen] = useState(false);
  const [layerId, setLayerId] = useState(layers.find((layer) => /accommodation|hotel/i.test(layer.name))?.id ?? layers[0]?.id ?? "");
  const remove = api.scouting.removeFromMap.useMutation({
    onSuccess: () => {
      void utils.invalidate();
      router.refresh();
      onDone();
    },
  });
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-3 self-start text-xs font-light text-[#c03654] hover:underline">
        Take off this event&rsquo;s board…
      </button>
    );
  }
  return (
    <div className="mt-3 space-y-2 rounded-lg border border-[#f3c4cd] bg-[#fdf0f2] p-2.5 text-xs">
      <p className="text-ink-900">
        Take <span className="font-medium">{pin.name}</span> off this event&rsquo;s board? It stays in our properties for other events; its tasks and anything booked stay as they are.
      </p>
      {layers.length > 0 && (
        <div className="space-y-1">
          <button type="button" disabled={remove.isPending || !layerId} onClick={() => remove.mutate({ id: pin.id, layerId })} className="bg-brand-400 hover:bg-brand-500 rounded-full px-3 py-1 font-medium text-white disabled:opacity-60">
            Take off, keep it on the map
          </button>
          <label className="text-ink-500 flex items-center gap-1.5">
            as a point on
            <select value={layerId} onChange={(e) => setLayerId(e.target.value)} className="border-ink-200 text-ink-900 min-w-0 flex-1 rounded-md border bg-white px-1 py-0.5">
              {layers.map((layer) => (
                <option key={layer.id} value={layer.id}>
                  {layer.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="flex gap-3">
        <button type="button" disabled={remove.isPending} onClick={() => remove.mutate({ id: pin.id, layerId: null })} className="font-medium text-[#c03654] hover:underline">
          Take off the board and the map
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-ink-500 hover:underline">
          Cancel
        </button>
      </div>
      {remove.isPending && <p className="text-ink-500">Removing…</p>}
      {remove.error && <p className="text-[#c03654]">{remove.error.message}</p>}
    </div>
  );
}

/** A point's layer, changed from its panel — one of the map's layers, or a new one (doc §3.7). */
function MoveToLayer({ place, layers }: { place: MapPlace; layers: MapLayer[] }) {
  const router = useRouter();
  const utils = api.useUtils();
  const [naming, setNaming] = useState<string | null>(null);
  const move = api.place.move.useMutation({
    onSuccess: () => {
      setNaming(null);
      void utils.invalidate();
      router.refresh();
    },
  });
  return (
    <div className="-mt-2 mb-3 text-xs">
      <label className="text-ink-500 flex items-center gap-1.5 font-light">
        Layer
        <select
          value={naming !== null ? "__new__" : (place.layerId ?? "")}
          disabled={move.isPending}
          onChange={(e) => (e.target.value === "__new__" ? setNaming("") : move.mutate({ ids: [place.id], layerId: e.target.value }))}
          className="border-ink-200 text-ink-900 min-w-0 flex-1 rounded-md border bg-white px-1.5 py-0.5"
        >
          {!place.layerId && <option value="">No layer</option>}
          {layers.map((layer) => (
            <option key={layer.id} value={layer.id}>
              {layer.name}
            </option>
          ))}
          <option value="__new__">+ A new layer…</option>
        </select>
      </label>
      {naming !== null && (
        <form
          className="mt-1 flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            move.mutate({ ids: [place.id], newLayer: naming });
          }}
        >
          <input value={naming} onChange={(e) => setNaming(e.target.value)} placeholder="New layer's name" autoFocus className="border-ink-200 min-w-0 flex-1 rounded-md border px-1.5 py-0.5" />
          <button type="submit" disabled={move.isPending || !naming.trim()} className="bg-brand-400 rounded-md px-2 font-medium text-white disabled:opacity-60">
            Move
          </button>
          <button type="button" onClick={() => setNaming(null)} className="text-ink-500 hover:underline">
            Cancel
          </button>
        </form>
      )}
      {move.isPending && <p className="text-ink-500 mt-0.5">Moving…</p>}
      {move.error && <p className="mt-0.5 text-[#c03654]">{move.error.message}</p>}
    </div>
  );
}

/**
 * A point that is only on the map — a hotel or apartments from research — put
 * on the properties board after all (the owner, 2026-11-24): its name (the
 * stars in front of it read off), hotel or apartments, and stars.
 */
function PlaceToBoard({ place, onDone }: { place: MapPlace; onDone: () => void }) {
  const router = useRouter();
  const utils = api.useUtils();
  const starred = /^\s*(\d)\s*\*\s*(.+)$/.exec(place.name) ?? (place.stars ? [place.name, String(place.stars), place.name] : null);
  const looksLikeApartments = /apartment|unit|residen|village|moxie|universit/i.test(`${place.layerName ?? ""} ${place.notes ?? ""}`);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(starred ? starred[2]!.trim() : place.name);
  const [type, setType] = useState<"HOTEL" | "APARTMENT" | "APARTHOTEL">(starred ? "HOTEL" : looksLikeApartments ? "APARTMENT" : "HOTEL");
  const [stars, setStars] = useState<number | null>(starred ? Math.min(5, Math.max(1, Number(starred[1]))) : null);
  const finished = () => {
    void utils.invalidate();
    router.refresh();
    onDone();
  };
  const add = api.place.toProperty.useMutation({ onSuccess: finished });
  const useExisting = api.place.toExistingProperty.useMutation({ onSuccess: finished });
  // A property we already have, by name or on the same spot (doc §3.7).
  const known = api.place.matchProperty.useQuery({ id: place.id }, { enabled: open });
  const [different, setDifferent] = useState(false);
  if (!open) {
    return (
      <div className="mb-4">
        <button type="button" onClick={() => setOpen(true)} className="bg-brand-400 hover:bg-brand-500 rounded-full px-3 py-1.5 text-xs font-medium text-white">
          ＋ Add to properties board
        </button>
        <p className="text-ink-500 mt-1 text-[11px] font-light">Only on the map for now. Adding it makes it a property on the event&rsquo;s board, with a contact task.</p>
      </div>
    );
  }
  const field = "border-ink-200 w-full rounded-lg border px-2 py-1 text-[13px]";
  if (known.isLoading) return <p className="text-ink-500 mb-4 text-xs font-light">Checking our properties…</p>;
  if (known.data && !different) {
    const match = known.data;
    return (
      <div className="mb-4 space-y-2 rounded-lg border border-[#f0d9a8] bg-[#fdf6e7] p-2.5 text-xs text-[#6b4a07]">
        <p>
          This looks like <span className="font-medium">{match.name}</span>, already in our properties ({match.by === "name" ? "same name" : match.by === "similar" ? "a similar name" : `${match.metres} m away`})
          {match.onBoard ? " — and on this event's board." : "."}
        </p>
        {useExisting.error && <p className="text-[#c03654]">{useExisting.error.message}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={useExisting.isPending} onClick={() => useExisting.mutate({ id: place.id, propertyId: match.id })} className="bg-brand-400 hover:bg-brand-500 rounded-full px-3 py-1 font-medium text-white disabled:opacity-60">
            {useExisting.isPending ? "…" : match.onBoard ? "Remove this point — the property has its pin" : `Put ${match.name} on the board`}
          </button>
          <button type="button" onClick={() => setDifferent(true)} className="text-ink-700 hover:underline">
            It is a different one
          </button>
          <button type="button" onClick={() => setOpen(false)} className="text-ink-500 hover:underline">
            Cancel
          </button>
        </div>
      </div>
    );
  }
  return (
    <form
      className="border-brand-200 bg-brand-50/50 mb-4 space-y-2 rounded-lg border p-2.5 text-xs"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate({ id: place.id, name, type, stars: type === "HOTEL" ? stars : null });
      }}
    >
      <p className="text-ink-900 font-medium">Add to properties board</p>
      <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" className={field} />
      <div className="flex gap-1">
        {(
          [
            ["HOTEL", "Hotel"],
            ["APARTMENT", "Apartments"],
            ["APARTHOTEL", "Aparthotel"],
          ] as const
        ).map(([value, label]) => (
          <button key={value} type="button" aria-pressed={type === value} onClick={() => setType(value)} className={`flex-1 rounded-full border px-2 py-0.5 ${type === value ? "border-brand-400 bg-brand-500 font-medium text-white" : "border-ink-200 text-ink-700 bg-white"}`}>
            {label}
          </button>
        ))}
      </div>
      {type === "HOTEL" && (
        <div className="flex items-center gap-1">
          <span className="text-ink-500 mr-1">Stars</span>
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" aria-pressed={stars === n} onClick={() => setStars(stars === n ? null : n)} className={`h-6 w-6 rounded-full border ${stars === n ? "border-brand-400 bg-brand-500 font-medium text-white" : "border-ink-200 text-ink-700 bg-white"}`}>
              {n}
            </button>
          ))}
        </div>
      )}
      {add.error && <p className="text-[#c03654]">{add.error.message}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={add.isPending} className="bg-brand-400 hover:bg-brand-500 rounded-full px-3 py-1 font-medium text-white disabled:opacity-60">
          {add.isPending ? "Adding…" : "Add"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-ink-500 hover:underline">
          Cancel
        </button>
      </div>
    </form>
  );
}

export function ScoutingMap({
  pins,
  places = [],
  availability = [],
  eventId,
  found = [],
  renderFound,
  searchPoint = null,
  layers = [],
  onlyPlaceId = null,
}: {
  pins: MapPin[];
  places?: MapPlace[];
  availability?: MapAvailability[];
  eventId?: string;
  /** Places to stay not in our system, from a search on the map — hollow purple dots (doc §3.9). */
  found?: { key: string; name: string; latitude: number; longitude: number }[];
  /** What a found place's panel says and offers. */
  renderFound?: (key: string) => React.ReactNode;
  /** The custom address being searched around — pinned while the search lasts. */
  searchPoint?: { label: string; latitude: number; longitude: number } | null;
  /** The event's map layers (doc §3.7) — with them, a Layers panel to show or hide each. */
  layers?: MapLayer[];
  /** A place chosen to search around: shown alone, the others hidden meanwhile. */
  onlyPlaceId?: string | null;
}) {
  const shown = useShown(eventId, layers);
  // A place on a hidden layer is not drawn; one on no layer always is.
  const visiblePlaces = onlyPlaceId
    ? places.filter((place) => place.id === onlyPlaceId)
    : places.filter((place) => {
        if (!place.layerId) return true;
        // A layer shown under our Hotels or Apartments is ticked with it.
        const group = layers.find((layer) => layer.id === place.layerId)?.groupedWith;
        return shown.isShown(group ?? place.layerId);
      });
  // Three layers of properties (the owner, 2026-11-19, split 2026-11-23): Contracted — hotels and
  // apartments together — then Hotels and Apartments for everything else, each ticked on or off.
  const contractedPins = pins.filter((pin) => pin.status === "CONTRACTED");
  const otherPins = pins.filter((pin) => pin.status !== "CONTRACTED");
  const apartmentPins = otherPins.filter((pin) => pin.type && isApartmentLike(pin.type));
  const resortPins = otherPins.filter((pin) => pin.type && isResort(pin.type));
  const hotelPins = otherPins.filter((pin) => !(pin.type && (isApartmentLike(pin.type) || isResort(pin.type))));
  const shownPins = [
    ...(shown.isShown("contracted") ? contractedPins : []),
    ...(shown.isShown("hotels") ? hotelPins : []),
    ...(shown.isShown("resorts") ? resortPins : []),
    ...(shown.isShown("apartments") ? apartmentPins : []),
  ];
  // A place being added from the Layers panel: its spot, and whether the next map click sets it.
  const [draftPoint, setDraftPoint] = useState<{ latitude: number; longitude: number } | null>(null);
  const [picking, setPicking] = useState(false);
  // A property added by pointing at the map: the form open, its spot, and whether the next click sets it.
  const [addingProperty, setAddingProperty] = useState(false);
  const [propertyPoint, setPropertyPoint] = useState<{ latitude: number; longitude: number } | null>(null);
  // The map's own address search (the owner, 2026-11-23): goes there, pins it, and can add it.
  const [lookupText, setLookupText] = useState("");
  const [lookedUp, setLookedUp] = useState<{ label: string; latitude: number; longitude: number } | null>(null);
  const lookedUpPoint = useMemo(() => (lookedUp ? { lat: lookedUp.latitude, lng: lookedUp.longitude } : null), [lookedUp]);
  // One of ours picked in the search: the map goes to it.
  const [focusPoint, setFocusPoint] = useState<Point | null>(null);
  const [pickingProperty, setPickingProperty] = useState(false);
  // Full screen takes the whole map — the Layers panel and a property's card with it — not Google's map alone.
  const frame = useRef<HTMLDivElement>(null);
  const [fullScreen, setFullScreen] = useState(false);
  useEffect(() => {
    const changed = () => setFullScreen(document.fullscreenElement === frame.current && frame.current !== null);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  const toggleFullScreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frame.current?.requestFullscreen();
  };
  const [openId, setOpenId] = useState<string | null>(null);

  /**
   * A click on a pin also reaches the map, whose own handler closes the panel
   * again — so a panel opened and shut in the same click, and nothing ever
   * appeared. Google's marker click carries no browser event to stop, so the
   * map ignores a click that lands immediately after one on a pin.
   */
  const pinClickedAt = useRef(0);
  /**
   * A property being moved (the owner, 2026-12-17: "I should be able to click and drag a property
   * to move it on the map"): its pin follows a drag or a click on the map until saved or cancelled.
   */
  const [moving, setMoving] = useState<{ pointId: string; latitude: number; longitude: number } | null>(null);
  /**
   * The right-click menu (the owner, 2026-12-17: "enable right clicking on the map, and add move on
   * map as one of the options"): on a property — its details, move it, its page; on the map — add
   * to the map there. Where it opens, inside the map.
   */
  const mapBox = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; pointId?: string; point?: { latitude: number; longitude: number } } | null>(null);
  const menuAt = (clientX: number, clientY: number) => {
    const box = mapBox.current?.getBoundingClientRect();
    return box ? { x: Math.min(clientX - box.left, box.width - 200), y: Math.min(clientY - box.top, box.height - 130) } : { x: clientX, y: clientY };
  };
  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (event.target instanceof Node && document.getElementById("map-menu")?.contains(event.target)) return;
      setMenu(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
    };
  }, [menu]);
  const openPin = (id: string) => {
    pinClickedAt.current = Date.now();
    setOpenId(id);
  };
  /**
   * Goes to one of ours and opens it — from the search box, or a point picked in its layer's list
   * (the owner, 2026-12-01, as on Google My Maps). Shown even if its layer is ticked off.
   */
  const goTo = (kind: "pin" | "place", key: string) => {
    const hit = kind === "pin" ? pins.find((pin) => pin.id === key) : places.find((place) => place.id === key);
    if (!hit) return null;
    if (kind === "pin") {
      const pin = hit as MapPin;
      const layer = pin.status === "CONTRACTED" ? "contracted" : pin.type && isApartmentLike(pin.type) ? "apartments" : pin.type && isResort(pin.type) ? "resorts" : "hotels";
      if (!shown.isShown(layer)) shown.toggle(layer);
    } else {
      const place = hit as MapPlace;
      const layer = place.layerId ? (layers.find((one) => one.id === place.layerId)?.groupedWith ?? place.layerId) : null;
      if (layer && !shown.isShown(layer)) shown.toggle(layer);
    }
    setLookedUp(null);
    setFocusPoint({ lat: hit.latitude, lng: hit.longitude });
    openPin(key);
    return hit;
  };

  /**
   * Google rejects a key by calling this global rather than by failing the
   * load, and draws an empty grey square. Without this the reader is left
   * guessing; the usual cause is the web address missing from the key's
   * allowed list.
   */
  const [keyRefused, setKeyRefused] = useState(false);
  useEffect(() => {
    window.gm_authFailure = () => setKeyRefused(true);
    return () => {
      delete window.gm_authFailure;
    };
  }, []);

  const points = useMemo<Point[]>(
    () => [
      // Around a chosen place, the map frames it and what was found near it — not every property.
      ...(onlyPlaceId ? [] : pins).map((pin) => ({ lat: pin.latitude, lng: pin.longitude })),
      ...(onlyPlaceId ? places.filter((place) => place.id === onlyPlaceId) : places).map((place) => ({ lat: place.latitude, lng: place.longitude })),
      ...found.map((place) => ({ lat: place.latitude, lng: place.longitude })),
      ...(searchPoint ? [{ lat: searchPoint.latitude, lng: searchPoint.longitude }] : []),
    ],
    [pins, places, found, searchPoint, onlyPlaceId],
  );

  // Searching another address while adding moves the pin to it.
  useEffect(() => {
    if (!addingProperty || !searchPoint) return;
    setPropertyPoint({ latitude: searchPoint.latitude, longitude: searchPoint.longitude });
    setPickingProperty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the searched spot itself changes
  }, [searchPoint?.latitude, searchPoint?.longitude]);

  const apiKey = env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!apiKey) {
    return <MapNotice>The map needs a Google Maps key — see docs/todos.md.</MapNotice>;
  }

  if (keyRefused) {
    return (
      <MapNotice>
        Google refused the map key for this address
        {typeof window === "undefined" ? "" : ` (${window.location.origin})`}.
        Add it to the key&rsquo;s allowed websites in Google Cloud — see
        docs/todos.md.
      </MapNotice>
    );
  }

  const openProperty = pins.find((pin) => pin.id === openId);
  const openPlace = places.find((place) => place.id === openId);

  return (
    <div ref={frame} className="border-ink-200/60 flex flex-col overflow-hidden rounded-xl border bg-white md:flex-row">
      <div ref={mapBox} className="relative min-w-0 flex-1">
        {menu && (
          <MapMenu
            menu={menu}
            pin={menu.pointId ? pins.find((pin) => pin.id === menu.pointId) : undefined}
            place={menu.pointId ? places.find((place) => place.id === menu.pointId) : undefined}
            canAdd={Boolean(eventId)}
            onDetails={(point) => openPin(point.id)}
            onMove={(point) => {
              openPin(point.id);
              setMoving({ pointId: point.id, latitude: point.latitude, longitude: point.longitude });
            }}
            onAdd={(point) => {
              setOpenId(null);
              setAddingProperty(true);
              setPropertyPoint(point);
              setPickingProperty(false);
            }}
            onClose={() => setMenu(null)}
          />
        )}
        {pickingProperty && (
          <p className="bg-ink-900 absolute top-16 left-1/2 z-10 -translate-x-1/2 rounded-full px-3 py-1.5 text-xs text-white shadow-md">Click the spot on the map</p>
        )}
        {/* The map's search and Add, together at the top (the owner, 2026-11-23). */}
        <div className="absolute top-2.5 left-1/2 z-20 flex w-[min(32rem,calc(100%-23rem))] min-w-56 -translate-x-1/2 items-start gap-2">
          {eventId && !addingProperty && (
          <button
            type="button"
            onClick={() => {
              setOpenId(null);
              setAddingProperty(true);
              // An address just searched on the map is where the pin goes — no second click (the owner, 2026-11-23).
              const spot = lookedUp ?? searchPoint;
              if (spot) setPropertyPoint({ latitude: spot.latitude, longitude: spot.longitude });
              setPickingProperty(!spot);
            }}
            className="bg-brand-400 hover:bg-brand-500 shrink-0 rounded-full px-4 py-2 text-[13px] font-medium whitespace-nowrap text-white shadow-md"
          >
            ＋ Add to the map
          </button>
          )}
          <div className="min-w-0 flex-1 rounded-lg shadow-md">
          <AddressSearch
            placeholder="Search an address, or a property on the map"
            ours={(query) => {
              const q = query.toLowerCase();
              return [
                ...pins.filter((pin) => pin.name.toLowerCase().includes(q)).map((pin) => ({ id: `pin:${pin.id}`, label: pin.name, detail: pin.status ? scoutingStatusLabels[pin.status] : "Property" })),
                ...places.filter((place) => place.name.toLowerCase().includes(q)).map((place) => ({ id: `place:${place.id}`, label: place.name, detail: place.layerName ?? placeCategoryLabels[place.category] })),
              ];
            }}
            onOurs={(id) => {
              const [kind, key] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
              const hit = goTo(kind as "pin" | "place", key);
              if (hit) setLookupText(hit.name);
            }}
            value={lookupText}
            onChange={(value) => {
              setLookupText(value);
              if (!value.trim()) setLookedUp(null);
            }}
            onFound={(place) => {
              if (place.latitude === null || place.longitude === null) return;
              const spot = { label: place.name ?? place.address ?? lookupText, latitude: place.latitude, longitude: place.longitude };
              setLookedUp(spot);
              setOpenId(null);
              setLookupText(place.address ?? spot.label);
              // Adding already: the pin goes there.
              if (addingProperty) {
                setPropertyPoint({ latitude: spot.latitude, longitude: spot.longitude });
                setPickingProperty(false);
              }
            }}
          />
          </div>
        </div>
        <button
          type="button"
          onClick={toggleFullScreen}
          title={fullScreen ? "Leave full screen" : "Full screen — with the layers"}
          aria-label={fullScreen ? "Leave full screen" : "Full screen"}
          className="text-ink-700 hover:text-ink-900 absolute top-2.5 right-2.5 z-10 flex h-10 w-10 items-center justify-center rounded-sm bg-white text-lg shadow-md"
        >
          {fullScreen ? "✕" : "⛶"}
        </button>
        {eventId && (
          <LayersPanel
            eventId={eventId}
            layers={layers}
            places={places}
            shown={shown}
            propertyCounts={{ contracted: contractedPins.length, hotels: hotelPins.length, resorts: resortPins.length, apartments: apartmentPins.length }}
            draftPoint={draftPoint}
            setDraftPoint={setDraftPoint}
            picking={picking}
            setPicking={setPicking}
            pinsIn={{ contracted: contractedPins, hotels: hotelPins, resorts: resortPins, apartments: apartmentPins }}
            onGoTo={goTo}
          />
        )}
        <APIProvider apiKey={apiKey}>
          <GoogleMap
            mapId={mapId}
            defaultCenter={points[0] ?? { lat: 46.8182, lng: 8.2275 }}
            defaultZoom={points.length ? 12 : 6}
            gestureHandling="greedy"
            clickableIcons={false}
            onContextmenu={(event) => {
              const dom = event.domEvent;
              const latLng = event.detail.latLng;
              if (!latLng || !(dom instanceof MouseEvent) || Date.now() - pinClickedAt.current < 300) return;
              setMenu({ ...menuAt(dom.clientX, dom.clientY), point: { latitude: latLng.lat, longitude: latLng.lng } });
            }}
            onClick={(event) => {
              // While moving a property, a click on the map puts it there.
              if (moving && event.detail.latLng) {
                setMoving({ ...moving, latitude: event.detail.latLng.lat, longitude: event.detail.latLng.lng });
                return;
              }
              // While adding, every click (not on a pin) puts the new pin there — a wrong spot is fixed by clicking again (the owner, 2026-11-23).
              if ((pickingProperty || addingProperty) && event.detail.latLng && Date.now() - pinClickedAt.current >= 300) {
                setPropertyPoint({ latitude: event.detail.latLng.lat, longitude: event.detail.latLng.lng });
                setPickingProperty(false);
                return;
              }
              if (picking && event.detail.latLng) {
                setDraftPoint({ latitude: event.detail.latLng.lat, longitude: event.detail.latLng.lng });
                setPicking(false);
                return;
              }
              if (Date.now() - pinClickedAt.current < 300) return;
              setOpenId(null);
            }}
            draggableCursor={picking || pickingProperty || addingProperty || moving ? "crosshair" : undefined}
            fullscreenControl={false}
            style={{ height: fullScreen ? "100vh" : MAP_HEIGHT, width: "100%" }}
          >
            <FitBounds
              points={points}
              fitKey={[
                points.length > 0 ? "ready" : "empty",
                onlyPlaceId ?? "",
                found.map((place) => place.key).join(","),
                searchPoint ? `${searchPoint.latitude},${searchPoint.longitude}` : "",
              ].join("|")}
            />
            <PanTo point={lookedUpPoint} />
            <PanTo point={focusPoint} />
            {lookedUp && !propertyPoint && (
              // The address looked up: a click on it adds something there.
              <AdvancedMarker
                position={{ lat: lookedUp.latitude, lng: lookedUp.longitude }}
                title={eventId ? `Add something at ${lookedUp.label}` : lookedUp.label}
                zIndex={970}
                clickable
                onClick={() => {
                  if (!eventId) return;
                  pinClickedAt.current = Date.now();
                  setOpenId(null);
                  setAddingProperty(true);
                  setPropertyPoint({ latitude: lookedUp.latitude, longitude: lookedUp.longitude });
                  setPickingProperty(false);
                }}
              >
                <span className="text-ink-900 flex -translate-y-1/2 items-center gap-2 rounded-full bg-white py-1 pr-1 pl-2.5 text-[12px] font-medium whitespace-nowrap shadow-lg">
                  📍 {lookedUp.label}
                  {eventId && <span className="bg-brand-400 rounded-full px-2.5 py-0.5 text-white">＋ Add here</span>}
                </span>
              </AdvancedMarker>
            )}
            <TransitLayer on={shown.isShown("transit")} />

            {visiblePlaces.map((place) => (
              <AdvancedMarker
                key={place.id}
                position={moving?.pointId === place.id ? { lat: moving.latitude, lng: moving.longitude } : { lat: place.latitude, lng: place.longitude }}
                title={moving?.pointId === place.id ? `${place.name} — drag to move` : place.name}
                zIndex={moving?.pointId === place.id ? 1000 : 10}
                clickable
                draggable={moving?.pointId === place.id}
                onDragEnd={(event) => {
                  const to = event.latLng;
                  if (to && moving?.pointId === place.id) setMoving({ pointId: place.id, latitude: to.lat(), longitude: to.lng() });
                }}
                onClick={() => openPin(place.id)}
              >
                {/* An icon in its layer's colour — its sport where it has one — named on pointing at it (2026-10-13). */}
                <span
                  className="group relative block translate-y-1/2"
                  onContextMenu={(event) => {
                    if (!eventId) return;
                    event.preventDefault();
                    event.stopPropagation();
                    pinClickedAt.current = Date.now();
                    setMenu({ ...menuAt(event.clientX, event.clientY), pointId: place.id });
                  }}
                >
                  <span
                    className={`flex h-7 w-7 items-center justify-center rounded-full border-2 border-white text-[14px] leading-none shadow-md transition-transform group-hover:scale-110 ${openId === place.id ? "ring-brand-300 scale-110 ring-4" : ""}`}
                    style={{ background: place.stars ? propertyColor({ stars: place.stars }) : (place.color ?? "#9b1c31") }}
                  >
                    {placeIcon(place)}
                  </span>
                  <span className="bg-ink-900 pointer-events-none absolute bottom-full left-1/2 mb-1.5 hidden -translate-x-1/2 rounded-full px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-white shadow-lg group-hover:block">
                    {place.stars ? `${place.stars}★ ` : ""}
                    {place.name}
                  </span>
                </span>
              </AdvancedMarker>
            ))}

            {shownPins.map((pin) => (
              <AdvancedMarker
                key={pin.id}
                position={moving?.pointId === pin.id ? { lat: moving.latitude, lng: moving.longitude } : { lat: pin.latitude, lng: pin.longitude }}
                title={moving?.pointId === pin.id ? `${pin.name} — drag to move` : pin.name}
                // Properties sit above the places they are measured against.
                zIndex={openId === pin.id ? 1000 : 100}
                clickable
                draggable={moving?.pointId === pin.id}
                onDragEnd={(event) => {
                  const to = event.latLng;
                  if (to && moving?.pointId === pin.id) setMoving({ pointId: pin.id, latitude: to.lat(), longitude: to.lng() });
                }}
                onClick={() => openPin(pin.id)}
              >
                {/* Our property (2026-10-13): a bed for a hotel, a house for an apartment, coloured by its stars. */}
                <span
                  className="group relative block translate-y-1/2"
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    pinClickedAt.current = Date.now();
                    setMenu({ ...menuAt(event.clientX, event.clientY), pointId: pin.id });
                  }}
                >
                  <span
                    className={`flex h-7 w-7 items-center justify-center rounded-md border-2 text-[14px] leading-none shadow-md transition-transform group-hover:scale-110 ${pin.status === "CONTRACTED" ? "border-[#0a7a47]" : "border-white"} ${openId === pin.id ? "ring-brand-300 scale-110 ring-4" : ""}`}
                    style={{ background: propertyColor(pin) }}
                  >
                    {pin.type && isApartmentLike(pin.type) ? "🏠" : pin.type && isResort(pin.type) ? "🏔️" : "🛏️"}
                  </span>
                  <span className="bg-ink-900 pointer-events-none absolute bottom-full left-1/2 mb-1.5 hidden -translate-x-1/2 rounded-full px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-white shadow-lg group-hover:block">
                    {pin.name}
                    {pin.stars ? ` · ${pin.stars}★` : ""}
                  </span>
                </span>
              </AdvancedMarker>
            ))}
            {found.map((place) => (
              <AdvancedMarker
                key={place.key}
                position={{ lat: place.latitude, lng: place.longitude }}
                title={`${place.name} — not in our system`}
                zIndex={openId === place.key ? 1000 : 50}
                clickable
                onClick={() => openPin(place.key)}
              >
                <span
                  className={`border-brand-500 block rounded-full border-2 bg-white shadow ${openId === place.key ? "h-4 w-4" : "h-3 w-3"}`}
                />
              </AdvancedMarker>
            ))}
            {propertyPoint && (
              <AdvancedMarker position={{ lat: propertyPoint.latitude, lng: propertyPoint.longitude }} title="The new property" zIndex={960}>
                <span className="block -translate-y-1/2 rounded-full bg-[#e5533d] px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-white shadow-lg">＋ New here</span>
              </AdvancedMarker>
            )}
            {draftPoint && (
              <AdvancedMarker position={{ lat: draftPoint.latitude, lng: draftPoint.longitude }} title="The new place" zIndex={950}>
                <span className="block -translate-y-1/2 rounded-full bg-[#e5533d] px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-white shadow-lg">＋ New place here</span>
              </AdvancedMarker>
            )}
            {searchPoint && (
              <AdvancedMarker position={{ lat: searchPoint.latitude, lng: searchPoint.longitude }} title={searchPoint.label} zIndex={900}>
                <span className="bg-brand-500 block max-w-64 truncate rounded-full px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-white shadow-lg">
                  📍 {searchPoint.label}
                </span>
              </AdvancedMarker>
            )}
          </GoogleMap>
        </APIProvider>
      </div>

      {addingProperty && eventId && (
        <aside className="border-ink-200/60 w-full shrink-0 overflow-y-auto border-t bg-white p-4 md:w-80 md:border-t-0 md:border-l">
          <AddPropertyForm
            eventId={eventId}
            layers={layers}
            point={propertyPoint}
            setPoint={setPropertyPoint}
            known={lookedUp ? { latitude: lookedUp.latitude, longitude: lookedUp.longitude, address: lookupText } : null}
            picking={pickingProperty}
            setPicking={setPickingProperty}
            onClose={() => {
              setAddingProperty(false);
              setPickingProperty(false);
              setPropertyPoint(null);
            }}
          />
        </aside>
      )}

      {openId && renderFound && found.some((place) => place.key === openId) && (
        <aside className="border-ink-200/60 w-full shrink-0 border-t bg-white p-4 md:w-80 md:border-t-0 md:border-l">
          <div className="mb-1 flex justify-end">
            <button type="button" onClick={() => setOpenId(null)} aria-label="Close" className="text-ink-500 hover:text-ink-900 -mt-1 px-1 text-lg leading-none">
              ×
            </button>
          </div>
          {renderFound(openId)}
        </aside>
      )}

      {(openProperty ?? openPlace) && (
        <SidePanel
          moving={moving && moving.pointId === (openProperty ?? openPlace)?.id ? moving : null}
          onMoveStart={() => {
            const open = openProperty ?? openPlace;
            if (open) setMoving({ pointId: open.id, latitude: open.latitude, longitude: open.longitude });
          }}
          onMoveEnd={() => setMoving(null)}
          pin={openProperty}
          place={openPlace}
          places={places}
          availability={availability}
          eventId={eventId}
          layers={layers}
          onClose={() => {
            setMoving(null);
            setOpenId(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * Asking a colleague to contact a property, from the event's map (doc
 * §4.11): who does it and a note make a hotel contact task — the same one
 * sourcing makes, with its checklist. An open one is shown instead, with a link.
 */
function ContactTaskBox({ propertyId, eventId }: { propertyId: string; eventId: string }) {
  const utils = api.useUtils();
  const existing = api.task.hotelContactFor.useQuery({ propertyId, eventId });
  const people = api.user.list.useQuery();
  const me = api.user.me.useQuery();
  const event = api.event.byId.useQuery({ id: eventId });
  const [assigneeId, setAssigneeId] = useState("");
  const [note, setNote] = useState("");
  const create = api.task.createHotelContact.useMutation({
    onSuccess: () => {
      setNote("");
      void utils.task.invalidate();
    },
  });
  // Whoever sources the event's accommodation, by default; otherwise you.
  const fallback = event.data?.accommodationManagers[0]?.id ?? me.data?.id ?? "";
  const chosen = assigneeId || fallback;

  if (existing.isLoading) return null;
  const task = existing.data;
  return (
    <div className="border-ink-200/60 mt-5 rounded-lg border p-3">
      <PanelHeading>Contact task</PanelHeading>
      {task ? (
        <p className="text-ink-700 text-[13px] font-light">
          {task.assignees.length ? `With ${task.assignees.map((person) => person.name ?? person.email).join(", ")}` : "Nobody on it yet"}
          {" · "}
          <Link href={`/tasks/${task.id}`} className="text-brand-700 font-medium hover:underline">
            Open the task →
          </Link>
        </p>
      ) : (
        <div className="space-y-2">
          <select
            value={chosen}
            onChange={(e) => setAssigneeId(e.target.value)}
            aria-label="Who contacts it"
            className="border-ink-200 w-full rounded-lg border bg-white px-2.5 py-1.5 text-[13px] font-light"
          >
            {(people.data ?? []).map((person) => (
              <option key={person.id} value={person.id}>
                {person.name ?? person.email}
                {person.id === me.data?.id ? " (me)" : ""}
              </option>
            ))}
          </select>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            placeholder="A note for them — what to ask, who to speak to"
            aria-label="Note"
            className="border-ink-200 focus:border-brand-400 w-full rounded-lg border bg-white px-2.5 py-1.5 text-[13px] font-light outline-none"
          />
          <button
            type="button"
            disabled={!chosen || create.isPending}
            onClick={() => create.mutate({ propertyId, eventId, assigneeId: chosen, note })}
            className="bg-brand-400 hover:bg-brand-500 w-full rounded-full px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-60"
          >
            {create.isPending ? "Creating…" : "Create contact task"}
          </button>
          {create.error && <p className="text-xs text-[#c03654]">{create.error.message}</p>}
        </div>
      )}
    </div>
  );
}
