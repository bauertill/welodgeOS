"use client";

import { APIProvider, Map as GoogleMap } from "@vis.gl/react-google-maps";
import { useEffect, useRef, useState } from "react";

import { EventMapArt } from "~/app/_components/event-map-art";
import { env } from "~/env";

/**
 * An event's card map (the owner 2026-12-03: a dot cloud alone read as "what's this?"): the real
 * coastline and streets, in We Lodge purple with no labels, and on it every property on the board
 * as a dot and every venue as a ring. It does not move or zoom — the card is a link. Without a
 * Maps key, or with almost no places, the drawn art instead.
 */
type Point = readonly [number, number];

/** Web Mercator, 0–1 across the world — the projection Google draws in. */
const mercator = ([lat, lng]: Point) => {
  const sin = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return [(lng + 180) / 360, 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)] as const;
};

/** The middle 96%: a few far-off places would otherwise shrink the city. */
function middle(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.round(q * (sorted.length - 1))]!;
  return sorted.length >= 12 ? [at(0.02), at(0.98)] : [sorted[0]!, sorted.at(-1)!];
}

const purple = [
  { elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "administrative", elementType: "geometry", stylers: [{ visibility: "off" }] },
  { featureType: "landscape", elementType: "geometry", stylers: [{ color: "#7a62dc" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#4a37a8" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#8d78e6" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#9d8aee" }] },
  { featureType: "road.local", stylers: [{ visibility: "off" }] },
];

export function EventMapLive({ points, venues, wide = false }: { points: Point[]; venues: Point[]; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ w: entry.contentRect.width, h: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const apiKey = env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  const all = [...points, ...venues];
  if (!apiKey || all.length < 3) return <EventMapArt points={points} venues={venues} wide={wide} />;

  const projected = all.map(mercator);
  const [minX, maxX] = middle(projected.map(([x]) => x));
  const [minY, maxY] = middle(projected.map(([, y]) => y));
  const cx = (minX! + maxX!) / 2;
  const cy = (minY! + maxY!) / 2;
  const centre = { lng: cx * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * cy))) * 180) / Math.PI };
  const w = size?.w ?? 600;
  const h = size?.h ?? 200;
  // The zoom at which the places fill most of the card; 256 px is the world's width at zoom 0.
  const fit = Math.min((w * 0.8) / Math.max((maxX! - minX!) * 256, 1e-9), (h * 0.78) / Math.max((maxY! - minY!) * 256, 1e-9));
  const zoom = Math.min(15, Math.max(2, Math.log2(fit)));
  const scale = 256 * 2 ** zoom;
  const at = (point: Point) => {
    const [x, y] = mercator(point);
    return [w / 2 + (x - cx) * scale, h / 2 + (y - cy) * scale] as const;
  };
  const shows = ([x, y]: readonly [number, number]) => x > -10 && y > -10 && x < w + 10 && y < h + 10;

  return (
    <div ref={box} className="absolute inset-0">
      {size && (
        <APIProvider apiKey={apiKey}>
          <GoogleMap
            className="absolute inset-0"
            center={centre}
            zoom={zoom}
            isFractionalZoomEnabled
            disableDefaultUI
            gestureHandling="none"
            keyboardShortcuts={false}
            clickableIcons={false}
            styles={purple}
            backgroundColor="#6a55d4"
          />
        </APIProvider>
      )}
      {/* Above the map, so a click opens the event rather than the map. */}
      <svg className="absolute inset-0 h-full w-full" aria-hidden="true">
        <rect width="100%" height="100%" fill="url(#tint)" />
        <defs>
          <linearGradient id="tint" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#614FC9" stopOpacity="0.35" />
            <stop offset="1" stopColor="#AB6CE2" stopOpacity="0.2" />
          </linearGradient>
        </defs>
        {size &&
          points.map(at).filter(shows).map(([x, y], i) => <circle key={`p${i}`} cx={x} cy={y} r={2.6} fill="white" fillOpacity={0.75} />)}
        {size &&
          venues.map(at).filter(shows).map(([x, y], i) => (
            <g key={`v${i}`}>
              <circle cx={x} cy={y} r={7} fill="#FFD166" fillOpacity={0.18} />
              <circle cx={x} cy={y} r={3.6} fill="none" stroke="#FFD166" strokeWidth={1.6} />
            </g>
          ))}
      </svg>
    </div>
  );
}
