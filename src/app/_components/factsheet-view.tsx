import { Lato } from "next/font/google";

import { Photo } from "~/app/_components/photo";
import { PrintButton } from "~/app/_components/print-button";
import type { FactsheetPhoto, ResolvedFactsheet } from "~/lib/factsheet";

/**
 * A property's factsheet as guests see it (doc §3.10, the owner 2026-12-04:
 * "you design it … I was merely showing you what content should go on it").
 * Four kinds of page — the cover, the stay, a page per room type with photos,
 * getting around — each laid out on a 16:9 page when there is room (a
 * screen, the PDF, the editor's preview) and stacked on a phone. Sizes follow
 * the page's own width, so the preview and the PDF match what guests see, and
 * every text sits in the flow of its page: a long line is cut short, never
 * spills over a photo. Never a rate.
 */

const lato = Lato({ subsets: ["latin"], weight: ["300", "400", "700", "900"] });

const NAVY = "#1e2e5d";
const PURPLE = "#614fc9";
const LIME = "#cefa05";
const MIST = "#f4f1fb";

const distance = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);

function Logo({ className = "" }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- our own small SVG, printed as it is
  return <img src="/welodge-logo.svg" alt="We Lodge" className={`w-auto ${className}`} />;
}

/** A small label over a heading. */
function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[11px] font-bold tracking-[0.18em] uppercase @lg:text-[1cqw]" style={{ color: PURPLE }}>
      {children}
    </p>
  );
}

function Rule() {
  return <span aria-hidden className="my-4 block h-1 w-10 rounded-full @lg:my-[1.6cqw] @lg:h-[0.45cqw] @lg:w-[4cqw]" style={{ backgroundColor: LIME }} />;
}

function Shot({ photo, alt, className = "", priority = false }: { photo: FactsheetPhoto | null | undefined; alt: string; className?: string; priority?: boolean }) {
  return (
    <div className={`relative overflow-hidden bg-[#e9e4f7] ${className}`}>
      {photo && <Photo src={photo.src} alt={photo.caption ?? alt} sizes="(max-width: 640px) 100vw, 60vw" priority={priority} />}
    </div>
  );
}

/** One page: the page's own width sets every size inside it. */
function Page({ children, grid }: { children: React.ReactNode; grid: string }) {
  return (
    <section className="factsheet-page @container overflow-hidden rounded-2xl bg-white shadow-sm print:h-[167mm] print:w-[297mm] print:rounded-none print:shadow-none">
      <div className={`flex flex-col @lg:aspect-[16/9] @lg:h-full ${grid.includes("grid-cols") ? "@lg:grid" : ""} ${grid}`} style={{ color: NAVY }}>
        {children}
      </div>
    </section>
  );
}

export function FactsheetView({ sheet, preview = false }: { sheet: ResolvedFactsheet; preview?: boolean }) {
  const shownRooms = sheet.rooms.slice(0, 4);
  const roomPages = sheet.rooms.filter((room) => room.photos.length > 0);
  const times = sheet.times.map((fact) => `${fact.label} ${fact.value}`).join(" · ");
  // Three photos across "Your stay", the ones there are used again rather than leaving a gap.
  const pool = sheet.gallery.length ? sheet.gallery : sheet.cover ? [sheet.cover] : [];
  const stayPhotos = [0, 1, 2].map((index) => pool.length ? pool[index % pool.length] : null);

  return (
    <div className={`${lato.className} ${preview ? "" : "-mx-6 -my-8 min-h-screen bg-[#efecf6] print:m-0 print:bg-white"}`}>
      {!preview && (
        <style>{`
          @page { size: 297mm 167mm; margin: 0; }
          @media print {
            main { padding: 0 !important; }
            body { background: #fff !important; }
            .factsheet-page { break-after: page; }
            .factsheet-page:last-child { break-after: auto; }
            * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          }
        `}</style>
      )}

      {!preview && (
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-5 print:hidden">
          <Logo className="h-7" />
          <PrintButton label="Download PDF" />
        </div>
      )}

      <div className={`mx-auto space-y-5 ${preview ? "" : "max-w-6xl px-3 pb-12 sm:px-4"} print:max-w-none print:space-y-0 print:p-0`}>
        {/* The cover: the photo across the whole page, 16:9 as photos are; the words on a card over it */}
        <Page grid="@lg:relative @lg:block">
          <Shot photo={sheet.cover} alt={sheet.title} priority className="aspect-video w-full @lg:absolute @lg:inset-0 @lg:aspect-auto @lg:h-full" />
          <div className="relative flex min-w-0 flex-col gap-3 bg-white p-6 @lg:absolute @lg:bottom-[3cqw] @lg:left-[3cqw] @lg:max-h-[46cqw] @lg:w-[42cqw] @lg:gap-0 @lg:overflow-hidden @lg:rounded-[1.4cqw] @lg:p-[3cqw] @lg:shadow-xl">
            <Logo className={`h-7 self-start @lg:mb-[2cqw] @lg:block @lg:h-[2.2cqw] ${preview ? "" : "hidden print:block"}`} />
            {sheet.place && <Eyebrow>{sheet.place}</Eyebrow>}
            <h1 className="mt-1 text-3xl leading-[1.08] font-black break-words @lg:mt-[0.6cqw] @lg:line-clamp-2 @lg:text-[3.6cqw]">{sheet.title}</h1>
            {sheet.subtitle && <p className="text-base font-light @lg:mt-[0.6cqw] @lg:line-clamp-2 @lg:text-[1.35cqw]">{sheet.subtitle}</p>}
            <Rule />
            {sheet.intro && <p className="text-[15px] leading-relaxed font-light text-[#3b4670] @lg:line-clamp-4 @lg:text-[1.2cqw]">{sheet.intro}</p>}
            {(sheet.stars || times) && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] font-light text-[#5a6489] @lg:mt-[1.4cqw] @lg:text-[1.05cqw]">
                {sheet.stars ? <span style={{ color: PURPLE }}>{"★".repeat(sheet.stars)}</span> : null}
                {times && <span>{times}</span>}
              </div>
            )}
          </div>
        </Page>

        {/* The stay: three 16:9 photos across the top, the rooms and what is included under them */}
        <Page grid="@lg:flex @lg:flex-col">
          <div className="grid grid-cols-1 gap-1.5 p-1.5 sm:grid-cols-3 @lg:grid-cols-3 @lg:gap-[0.6cqw] @lg:p-[0.6cqw]">
            {stayPhotos.map((photo, index) => (
              <Shot key={`${photo?.id ?? "none"}-${index}`} photo={photo} alt={sheet.title} className={`aspect-video w-full rounded-lg @lg:rounded-[0.8cqw] ${index > 0 ? "max-sm:hidden" : ""}`} />
            ))}
          </div>
          <div className="grid min-h-0 flex-1 gap-6 p-6 @lg:grid-cols-[40%_1fr] @lg:gap-[3.5cqw] @lg:px-[3.6cqw] @lg:pt-[2cqw] @lg:pb-[2.4cqw]">
            <div className="min-w-0">
              <Eyebrow>{sheet.apartments ? "The apartments" : "The rooms"}</Eyebrow>
              <h2 className="mt-1 text-2xl font-black @lg:mt-[0.4cqw] @lg:text-[2.6cqw]">Your stay</h2>
              {shownRooms.length > 0 && (
                <ul className="mt-3 divide-y divide-[#e6e1f3] border-y border-[#e6e1f3] @lg:mt-[1.2cqw]">
                  {shownRooms.map((room) => (
                    <li key={room.id} className="min-w-0 py-2 @lg:py-[0.7cqw]">
                      <span className="block truncate text-[15px] font-bold @lg:text-[1.25cqw]">{room.name}</span>
                      <span className="block truncate text-[13px] font-light text-[#5a6489] @lg:text-[1cqw]">{room.facts.slice(0, 4).join(" · ")}</span>
                    </li>
                  ))}
                </ul>
              )}
              {sheet.rooms.length > shownRooms.length && (
                <p className="mt-1 text-[12px] font-light text-[#5a6489] @lg:text-[1cqw]">and {sheet.rooms.length - shownRooms.length} more room types</p>
              )}
            </div>
            {sheet.highlights.length > 0 && (
              <div className="min-w-0">
                <Eyebrow>What&apos;s included</Eyebrow>
                <ul className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1.5 @sm:grid-cols-2 @lg:mt-[1.4cqw] @lg:gap-x-[2cqw] @lg:gap-y-[0.8cqw]">
                  {sheet.highlights.map((line, index) => (
                    <li key={`${index}-${line}`} className="flex min-w-0 items-center gap-2 text-[14px] font-light @lg:gap-[0.7cqw] @lg:text-[1.15cqw]">
                      <span
                        aria-hidden
                        className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white @lg:h-[1.4cqw] @lg:w-[1.4cqw] @lg:text-[0.8cqw]"
                        style={{ backgroundColor: PURPLE }}
                      >
                        ✓
                      </span>
                      <span className="truncate">{line}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Page>

        {/* A page per room type that has photos of its own: its facts in a band, its photos 16:9 under it */}
        {roomPages.map((room) => (
          <Page key={room.id} grid="@lg:flex @lg:flex-col">
            <div className="flex min-w-0 flex-col gap-2 p-6 @lg:h-[14cqw] @lg:shrink-0 @lg:flex-row @lg:items-center @lg:gap-[3cqw] @lg:overflow-hidden @lg:px-[3.6cqw] @lg:py-0" style={{ backgroundColor: MIST }}>
              <div className="min-w-0 @lg:w-[38%]">
                <Eyebrow>{sheet.apartments ? "Apartment type" : "Room type"}</Eyebrow>
                <h2 className="mt-1 text-2xl leading-tight font-black break-words @lg:mt-[0.5cqw] @lg:line-clamp-2 @lg:text-[2.6cqw]">{room.name}</h2>
              </div>
              <div className="min-w-0 flex-1">
                {room.facts.length > 0 && (
                  <p className="text-[15px] font-light @lg:line-clamp-1 @lg:text-[1.25cqw]">{room.facts.join(" · ")}</p>
                )}
                {room.text && <p className="mt-1 text-[14px] leading-relaxed font-light text-[#3b4670] @lg:mt-[0.5cqw] @lg:line-clamp-2 @lg:text-[1.1cqw]">{room.text}</p>}
              </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1.5 p-1.5 @lg:flex-row @lg:items-start @lg:gap-[1cqw] @lg:p-[1cqw]">
              {room.photos.map((photo) => (
                <figure key={photo.id} className={`flex w-full min-w-0 flex-col ${room.photos.length > 1 ? "@lg:w-[48.5cqw]" : "@lg:w-[66cqw]"}`}>
                  <Shot photo={photo} alt={room.name} className="aspect-video w-full rounded-lg @lg:rounded-[0.8cqw]" />
                  {photo.caption && <figcaption className="truncate px-1 pt-1.5 text-[12px] font-bold @lg:pt-[0.5cqw] @lg:text-[1.05cqw]">{photo.caption}</figcaption>}
                </figure>
              ))}
            </div>
          </Page>
        ))}

        {/* Getting around, and goodbye: a 16:9 photo and the last line on the left, the places on the right */}
        <Page grid="@lg:grid-cols-[46%_54%]">
          <div className="flex min-w-0 flex-col gap-1.5 p-1.5 @lg:gap-[1cqw] @lg:p-[0.6cqw]">
            <Shot photo={sheet.nearbyPhoto} alt={sheet.title} className="aspect-video w-full rounded-lg @lg:rounded-[0.8cqw]" />
            {/* On a phone the last line comes last, after the places. */}
            <div className="hidden flex-1 flex-col justify-between gap-4 rounded-xl p-4 @lg:flex @lg:rounded-[1cqw] @lg:p-[2.4cqw]" style={{ backgroundColor: MIST }}>
              <p className="min-w-0 text-lg leading-snug font-bold break-words @lg:line-clamp-3 @lg:text-[1.9cqw]">{sheet.closing}</p>
              <Logo className="h-6 self-start @lg:h-[2.2cqw]" />
            </div>
          </div>
          <div className="flex min-w-0 flex-col p-6 @lg:p-[3.6cqw]">
            <Eyebrow>Location</Eyebrow>
            <h2 className="mt-1 text-2xl font-black @lg:mt-[0.5cqw] @lg:text-[2.8cqw]">Getting around</h2>
            {sheet.address && <p className="mt-1 text-[14px] font-light text-[#5a6489] @lg:line-clamp-1 @lg:text-[1.15cqw]">{sheet.address}</p>}
            {sheet.nearby.length > 0 && (
              <table className="mt-4 w-full table-fixed text-[14px] @lg:mt-[1.6cqw] @lg:text-[1.15cqw]">
                <tbody className="divide-y divide-[#e6e1f3] border-y border-[#e6e1f3]">
                  {sheet.nearby.map((place) => (
                    <tr key={place.name}>
                      <td className="truncate py-2 pr-3 font-bold @lg:py-[0.8cqw]">{place.name}</td>
                      <td className="w-[22%] py-2 text-right font-light whitespace-nowrap text-[#5a6489] @lg:py-[0.8cqw]">{distance(place.km)}</td>
                      <td className="w-[26%] py-2 text-right whitespace-nowrap @lg:py-[0.8cqw]">{place.minutes !== null ? `${place.minutes} min by car` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {sheet.mapUrl && (
              <a
                href={sheet.mapUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-4 self-start rounded-full px-4 py-2 text-[13px] font-bold text-white @lg:mt-[1.6cqw] @lg:px-[1.6cqw] @lg:py-[0.7cqw] @lg:text-[1.05cqw]"
                style={{ backgroundColor: PURPLE }}
              >
                Open in Google Maps ↗
              </a>
            )}
            <div className="mt-6 flex flex-col gap-3 rounded-xl p-4 @lg:hidden" style={{ backgroundColor: MIST }}>
              <p className="text-lg leading-snug font-bold break-words">{sheet.closing}</p>
              <Logo className="h-6 self-start" />
            </div>
          </div>
        </Page>
      </div>
    </div>
  );
}
