import { Lato } from "next/font/google";

import { Photo } from "~/app/_components/photo";
import { PrintButton } from "~/app/_components/print-button";
import type { RouterOutputs } from "~/trpc/react";

/**
 * A property's factsheet as guests see it (doc §3.10, the owner 2026-12-04),
 * drawn after the team's own factsheets: a cover, the rooms and amenities
 * beside four photos, a page for each room type that has its own photos (a
 * floor plan, say), then what is nearby and the closing line. Each part is a
 * 16:9 page — stacked on a phone, one per sheet when printed or saved as a
 * PDF. We Lodge's look: Lato, purple #614fc9, navy #1e2e5d, lime #cefa05.
 * Never a rate: the data it is given has none.
 */
export type Factsheet = RouterOutputs["factsheet"]["shared"];

const lato = Lato({ subsets: ["latin"], weight: ["300", "400", "700", "900"], variable: "--font-lato" });

const PURPLE = "#614fc9";
const NAVY = "#1e2e5d";
const LIME = "#cefa05";

const distance = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1).replace(".", ",")} km`);
const number = (value: number) => String(value).replace(".", ",");

/** "2 Bed, 2 Bath" for an apartment; "1 King · sleeps 2 · 28 m²" for a hotel room. */
function roomLine(room: Factsheet["rooms"][number], apartments: boolean) {
  if (apartments && room.bedrooms) {
    return [`${room.bedrooms} Bed`, room.bathrooms ? `${number(room.bathrooms)} Bath` : null].filter(Boolean).join(", ");
  }
  return room.name;
}
function roomFacts(room: Factsheet["rooms"][number]) {
  return [
    room.beds,
    room.bedrooms ? `${room.bedrooms} ${room.bedrooms === 1 ? "bedroom" : "bedrooms"}` : null,
    room.bathrooms ? `${number(room.bathrooms)} ${room.bathrooms === 1 ? "bathroom" : "bathrooms"}` : null,
    room.sleeps ? `Sleeps ${room.sleeps}` : null,
    room.size,
  ].filter((fact): fact is string => Boolean(fact));
}

function Logo({ className = "" }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- our own small SVG, printed as it is
  return <img src="/welodge-logo.svg" alt="We Lodge" className={className} />;
}

function Plus({ color = LIME }: { color?: string }) {
  return (
    <span aria-hidden className="block text-[2.2em] leading-[0.6] font-black" style={{ color }}>
      +
    </span>
  );
}

/** One page of the factsheet: 16:9 on a screen wider than a phone, a sheet of its own in print. */
function Slide({ children, className = "", style }: { children: React.ReactNode; className?: string; style?: React.CSSProperties }) {
  return (
    <section
      className={`factsheet-slide relative w-full overflow-hidden bg-white sm:aspect-[16/9] print:aspect-auto print:h-[167mm] print:w-[297mm] ${className}`}
      style={style}
    >
      {children}
    </section>
  );
}

function Shot({ src, alt, className = "", priority = false }: { src: string | undefined; alt: string; className?: string; priority?: boolean }) {
  if (!src) return <div className={`bg-[#ece0fa] ${className}`} />;
  return (
    <div className={`relative overflow-hidden ${className}`}>
      <Photo src={src} alt={alt} sizes="(max-width: 640px) 100vw, 50vw" priority={priority} />
    </div>
  );
}

export function FactsheetView({ sheet }: { sheet: Factsheet }) {
  const apartments = sheet.type === "APARTMENT";
  const cover = sheet.photos[0];
  // The room types with photos of their own get a page each; the rest of the photos fill the others.
  const roomPages = sheet.rooms
    .map((room) => ({ room, photos: sheet.photos.filter((photo) => photo.categoryId === room.id).slice(0, 2) }))
    .filter((page) => page.photos.length > 0);
  const general = sheet.photos.slice(1).filter((photo) => !roomPages.some((page) => page.photos.includes(photo)));
  const grid = (general.length ? general : sheet.photos.slice(1)).slice(0, 4);
  const closing = general[4] ?? general[general.length - 1] ?? cover;
  const where = [sheet.address, sheet.area ?? sheet.city].filter(Boolean).join(", ");
  const subtitle = apartments && sheet.totalRooms ? `${sheet.totalRooms} ${sheet.totalRooms === 1 ? "apartment" : "apartments"}` : where;

  const bullets = [
    ...sheet.rooms.map((room) => roomLine(room, apartments)),
    ...sheet.amenities,
    ...sheet.details.filter((detail) => !["Check-in", "Check-out"].includes(detail.label)).map((detail) => `${detail.label}: ${detail.value}`),
  ];
  const times = sheet.details.filter((detail) => ["Check-in", "Check-out"].includes(detail.label));

  return (
    <div className={`${lato.className} -mx-6 -my-8 bg-[#f4f2fa] print:m-0 print:bg-white`}>
      <style>{`
        /* The rounded shapes of the slides — only where a page is wide enough to sit them on a photo. */
        @media (min-width: 640px), print {
          [data-blob="cover"] { border-bottom-right-radius: 100% 85%; }
          [data-blob="rooms"] { border-radius: 46% 54% 50% 50% / 40% 40% 60% 60%; }
          [data-blob="nearby"] { border-radius: 40% 60% 55% 45% / 35% 40% 60% 65%; }
          [data-blob="closing"] { border-top-right-radius: 90% 100%; }
        }
        @page { size: 297mm 167mm; margin: 0; }
        @media print {
          main { padding: 0 !important; }
          body { background: #fff !important; }
          .factsheet-slide { break-after: page; }
          .factsheet-slide:last-child { break-after: auto; }
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 print:hidden">
        <Logo className="h-7" />
        <PrintButton label="Download PDF" />
      </div>

      <div className="mx-auto max-w-6xl space-y-4 px-0 pb-10 sm:px-4 print:max-w-none print:space-y-0 print:p-0">
        {/* 1 — The cover */}
        <Slide>
          <Shot priority src={cover?.src} alt={sheet.name} className="h-64 sm:absolute sm:inset-0 sm:h-auto print:absolute print:inset-0 print:h-auto" />
          <div
            className="relative bg-white px-6 pt-6 pb-8 sm:absolute sm:top-0 sm:left-0 sm:w-[38%] sm:pt-[2.5%] sm:pr-[6%] sm:pb-[5%] sm:pl-[2%] print:absolute print:top-0 print:left-0 print:w-[38%] print:pt-[2.5%] print:pr-[6%] print:pb-[5%] print:pl-[2%]"
            data-blob="cover"
          >
            <Logo className="h-10 sm:h-[3.4vw] sm:max-h-12 print:h-12" />
            <div className="mt-6 sm:mt-[6%]">
              <Plus color={PURPLE} />
              <h1 className="mt-2 text-3xl leading-tight font-black sm:text-[2.6vw] lg:text-4xl print:text-4xl" style={{ color: NAVY }}>
                {sheet.name}
              </h1>
              {subtitle && (
                <p className="mt-1 text-base font-bold italic sm:text-[1.3vw] lg:text-lg print:text-lg" style={{ color: NAVY }}>
                  {subtitle}
                </p>
              )}
              {sheet.stars ? <p className="mt-1 text-sm tracking-widest text-[#ab6ce2]">{"★".repeat(sheet.stars)}</p> : null}
              {sheet.description && (
                <p className="mt-3 line-clamp-4 max-w-[90%] text-[13px] leading-snug font-light sm:text-[1vw] lg:text-[13px] print:text-[13px]" style={{ color: NAVY }}>
                  {sheet.description}
                </p>
              )}
            </div>
          </div>
        </Slide>

        {/* 2 — Rooms and amenities, beside four photos */}
        <Slide>
          <div className="grid h-full grid-cols-2 grid-rows-2 gap-0 max-sm:h-80 print:grid">
            {[0, 1, 2, 3].map((at) => (
              <Shot key={at} src={grid[at]?.src ?? grid[at % Math.max(grid.length, 1)]?.src ?? cover?.src} alt={grid[at]?.caption ?? sheet.name} className="h-full" />
            ))}
          </div>
          <div
            className="relative px-8 py-8 text-white sm:absolute sm:top-[2.5%] sm:left-[0.7%] sm:max-h-[95%] sm:w-[34%] sm:overflow-hidden sm:pt-[4.5%] sm:pr-[3%] sm:pb-[3%] sm:pl-[3.5%] print:absolute print:top-[2.5%] print:left-[0.7%] print:max-h-[95%] print:w-[34%] print:overflow-hidden print:pt-[4.5%] print:pr-[3%] print:pb-[3%] print:pl-[3.5%]"
            data-blob="rooms" style={{ backgroundColor: PURPLE }}
          >
            <Plus />
            <h2 className="mt-1 text-3xl leading-none font-black sm:text-[2.6vw] lg:text-4xl print:text-4xl" style={{ color: LIME }}>
              {apartments ? "The Apartments" : <>Rooms &amp;<br />Amenities</>}
            </h2>
            <ul className={`mt-4 list-disc space-y-0.5 pl-5 text-[15px] sm:text-[1.1vw] lg:text-[15px] print:text-[14px] ${bullets.length > 8 ? "sm:columns-2 sm:gap-6 print:columns-2 print:gap-6" : ""}`}>
              {bullets.slice(0, 12).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {times.length > 0 && (
              <p className="mt-3 pl-5 text-[13px] font-light opacity-90 sm:text-[1vw] lg:text-[13px] print:text-[13px]">
                {times.map((detail) => `${detail.label} ${detail.value}`).join(" · ")}
              </p>
            )}
          </div>
        </Slide>

        {/* 3 — A page for each room type with photos of its own: a floor plan, say */}
        {roomPages.map(({ room, photos }) => (
          <Slide key={room.id} style={{ background: `linear-gradient(100deg, ${PURPLE} 0%, #ab6ce2 55%, #f29bff 100%)` }}>
            <div className="grid h-full gap-6 p-6 sm:grid-cols-[30%_1fr] sm:p-[3%] print:grid-cols-[30%_1fr] print:p-[3%]">
              <div className="text-white">
                <Plus />
                <h2 className="mt-1 text-3xl leading-tight font-black sm:text-[2.6vw] lg:text-4xl print:text-4xl" style={{ color: LIME }}>
                  {room.name}
                </h2>
                <ul className="mt-3 list-disc space-y-0.5 pl-5 text-[15px] sm:text-[1.15vw] lg:text-[15px] print:text-[15px]">
                  {roomFacts(room).map((fact) => (
                    <li key={fact}>{fact}</li>
                  ))}
                </ul>
              </div>
              <div className={`grid gap-6 ${photos.length > 1 ? "sm:grid-cols-2 print:grid-cols-2" : ""}`}>
                {photos.map((photo) => (
                  <figure key={photo.id} className="flex min-h-0 flex-col">
                    {photo.caption && <figcaption className="mb-2 text-center text-lg font-bold text-white sm:text-[1.5vw] lg:text-xl print:text-lg">{photo.caption}</figcaption>}
                    <Shot src={photo.src} alt={photo.caption ?? room.name} className="aspect-[4/3] w-full rounded-sm bg-white sm:aspect-auto sm:flex-1 print:aspect-auto print:flex-1" />
                  </figure>
                ))}
              </div>
            </div>
            <Logo className="absolute right-[2%] bottom-[3%] hidden h-[6%] sm:block print:block" />
          </Slide>
        ))}

        {/* 4 — What is nearby, and the closing line */}
        <Slide>
          <Shot src={closing?.src} alt={sheet.name} className="h-56 sm:absolute sm:inset-0 sm:h-auto print:absolute print:inset-0 print:h-auto" />
          <div
            className="relative px-8 py-8 text-white sm:absolute sm:top-[1%] sm:left-[3%] sm:w-[36%] sm:px-[3%] sm:py-[3.5%] print:absolute print:top-[1%] print:left-[3%] print:w-[36%] print:px-[3%] print:py-[3.5%]"
            data-blob="nearby" style={{ backgroundColor: PURPLE }}
          >
            <div className="flex items-start gap-2">
              <Plus />
              <h2 className="text-3xl leading-none font-black sm:text-[2.6vw] lg:text-4xl print:text-4xl" style={{ color: LIME }}>
                Nearby
                <br />& Noteworthy
              </h2>
            </div>
            <p className="mt-3 text-lg leading-snug font-light sm:text-[1.5vw] lg:text-xl print:text-lg" style={{ color: LIME }}>
              {sheet.nearby.length ? "Essentials and key spots, just minutes away" : where || "Where to find us"}
            </p>
            {sheet.nearby.length > 0 && (
              <table className="mt-4 text-[15px] sm:text-[1.2vw] lg:text-base print:text-[16px]">
                <tbody>
                  {sheet.nearby.map((place) => (
                    <tr key={place.name}>
                      <td className="py-0.5 pr-4 text-right align-top">{place.name}</td>
                      <td className="py-0.5 whitespace-nowrap">
                        {distance(place.km)}
                        {place.minutes !== null ? ` - ${place.minutes} min` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div
            className="relative flex items-center gap-6 bg-white px-8 py-6 sm:absolute sm:bottom-0 sm:left-0 sm:w-[58%] sm:px-[3%] sm:pt-[3%] sm:pb-[2%] print:absolute print:bottom-0 print:left-0 print:w-[58%] print:px-[3%] print:pt-[3%] print:pb-[2%]"
            data-blob="closing"
          >
            <Logo className="h-9 shrink-0 sm:h-[3vw] sm:max-h-11 print:h-10" />
            <div>
              <Plus color={PURPLE} />
              <p className="mt-1 text-2xl leading-tight font-black sm:text-[2.3vw] lg:text-3xl print:text-3xl" style={{ color: NAVY }}>
                {sheet.tagline || "Stay close to the action!"}
              </p>
            </div>
          </div>
          {sheet.mapUrl && (
            <a
              href={sheet.mapUrl}
              target="_blank"
              rel="noreferrer"
              className="absolute right-[2%] bottom-[3%] flex h-24 w-24 flex-col items-center justify-center rounded-full text-center text-[12px] font-bold text-white underline shadow-lg max-sm:top-4 max-sm:right-4 sm:h-[10vw] sm:max-h-32 sm:w-[10vw] sm:max-w-32"
              style={{ backgroundColor: PURPLE, color: LIME }}
            >
              <span className="text-2xl no-underline" aria-hidden>
                🗺️
              </span>
              View on Maps
            </a>
          )}
        </Slide>
      </div>
    </div>
  );
}
