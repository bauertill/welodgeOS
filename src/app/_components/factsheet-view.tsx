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
      <div className={`flex flex-col @lg:grid @lg:aspect-[16/9] @lg:h-full ${grid}`} style={{ color: NAVY }}>
        {children}
      </div>
    </section>
  );
}

export function FactsheetView({ sheet, preview = false }: { sheet: ResolvedFactsheet; preview?: boolean }) {
  const shownRooms = sheet.rooms.slice(0, 4);
  const roomPages = sheet.rooms.filter((room) => room.photos.length > 0);
  const times = sheet.times.map((fact) => `${fact.label} ${fact.value}`).join(" · ");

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
        {/* The cover */}
        <Page grid="@lg:grid-cols-[42%_58%]">
          <Shot photo={sheet.cover} alt={sheet.title} priority className="order-first h-64 @lg:order-last @lg:h-full" />
          <div className="flex min-w-0 flex-col justify-between gap-8 p-6 @lg:gap-0 @lg:p-[4cqw]">
            <Logo className={`h-7 self-start @lg:block @lg:h-[2.4cqw] ${preview ? "" : "hidden print:block"}`} />
            <div className="min-w-0">
              {sheet.place && <Eyebrow>{sheet.place}</Eyebrow>}
              <h1 className="mt-2 text-3xl leading-[1.08] font-black break-words @lg:mt-[0.8cqw] @lg:line-clamp-3 @lg:text-[4.2cqw]">{sheet.title}</h1>
              {sheet.subtitle && <p className="mt-2 text-base font-light @lg:mt-[0.8cqw] @lg:line-clamp-2 @lg:text-[1.5cqw]">{sheet.subtitle}</p>}
              <Rule />
              {sheet.intro && <p className="text-[15px] leading-relaxed font-light text-[#3b4670] @lg:line-clamp-6 @lg:text-[1.3cqw]">{sheet.intro}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] font-light text-[#5a6489] @lg:text-[1.1cqw]">
              {sheet.stars ? <span style={{ color: PURPLE }}>{"★".repeat(sheet.stars)}</span> : null}
              {times && <span>{times}</span>}
            </div>
          </div>
        </Page>

        {/* The stay: photos, the rooms and what is included */}
        <Page grid="@lg:grid-cols-[55%_45%]">
          <div className={`grid h-72 gap-1.5 p-1.5 @lg:h-full @lg:gap-[0.6cqw] @lg:p-[0.6cqw] ${sheet.gallery.length > 1 ? "grid-cols-2" : ""} ${sheet.gallery.length > 2 ? "grid-rows-2" : ""}`}>
            {(sheet.gallery.length ? sheet.gallery : [sheet.cover]).map((photo, index) => (
              <Shot key={photo?.id ?? index} photo={photo} alt={sheet.title} className={`h-full rounded-lg @lg:rounded-[0.8cqw] ${index === 0 && sheet.gallery.length > 2 ? "row-span-2" : ""}`} />
            ))}
          </div>
          <div className="flex min-w-0 flex-col p-6 @lg:p-[3.6cqw]">
            <Eyebrow>{sheet.apartments ? "The apartments" : "The rooms"}</Eyebrow>
            <h2 className="mt-1 text-2xl font-black @lg:mt-[0.5cqw] @lg:text-[2.8cqw]">Your stay</h2>
            {shownRooms.length > 0 && (
              <ul className="mt-4 divide-y divide-[#e6e1f3] border-y border-[#e6e1f3] @lg:mt-[1.6cqw]">
                {shownRooms.map((room) => (
                  <li key={room.id} className="flex min-w-0 flex-col py-2 @lg:flex-row @lg:items-baseline @lg:justify-between @lg:gap-3 @lg:py-[0.8cqw]">
                    <span className="truncate text-[15px] font-bold @lg:text-[1.3cqw]">{room.name}</span>
                    <span className="text-[13px] font-light @lg:truncate @lg:text-right text-[#5a6489] @lg:text-[1.05cqw]">{room.facts.slice(0, 3).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            )}
            {sheet.rooms.length > shownRooms.length && (
              <p className="mt-1 text-[12px] font-light text-[#5a6489] @lg:text-[1cqw]">and {sheet.rooms.length - shownRooms.length} more room types</p>
            )}
            {sheet.highlights.length > 0 && (
              <>
                <p className="mt-5 text-[13px] font-bold @lg:mt-[2cqw] @lg:text-[1.15cqw]">What&apos;s included</p>
                <ul className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1.5 @sm:grid-cols-2 @lg:mt-[0.8cqw] @lg:gap-x-[2cqw] @lg:gap-y-[0.7cqw]">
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
              </>
            )}
          </div>
        </Page>

        {/* A page per room type that has photos of its own */}
        {roomPages.map((room) => (
          <Page key={room.id} grid="@lg:grid-cols-[36%_64%]">
            <div className="flex min-w-0 flex-col justify-center p-6 @lg:p-[4cqw]" style={{ backgroundColor: MIST }}>
              <Eyebrow>{sheet.apartments ? "Apartment type" : "Room type"}</Eyebrow>
              <h2 className="mt-2 text-2xl leading-tight font-black break-words @lg:mt-[0.8cqw] @lg:line-clamp-2 @lg:text-[3cqw]">{room.name}</h2>
              <Rule />
              {room.facts.length > 0 && (
                <ul className="space-y-1 text-[15px] font-light @lg:space-y-[0.5cqw] @lg:text-[1.3cqw]">
                  {room.facts.map((fact) => (
                    <li key={fact} className="truncate">
                      {fact}
                    </li>
                  ))}
                </ul>
              )}
              {room.text && <p className="mt-4 text-[14px] leading-relaxed font-light text-[#3b4670] @lg:mt-[1.6cqw] @lg:line-clamp-5 @lg:text-[1.15cqw]">{room.text}</p>}
            </div>
            <div className={`grid min-h-0 gap-1.5 p-1.5 @lg:gap-[0.6cqw] @lg:p-[0.6cqw] ${room.photos.length > 1 ? "@lg:grid-cols-2" : ""}`}>
              {room.photos.map((photo) => (
                <figure key={photo.id} className="flex min-h-0 flex-col">
                  <Shot photo={photo} alt={room.name} className="h-60 rounded-lg @lg:h-auto @lg:flex-1 @lg:rounded-[0.8cqw]" />
                  {photo.caption && <figcaption className="truncate px-1 pt-1.5 text-[12px] font-bold @lg:pt-[0.6cqw] @lg:text-[1.05cqw]">{photo.caption}</figcaption>}
                </figure>
              ))}
            </div>
          </Page>
        ))}

        {/* Getting around, and goodbye */}
        <Page grid="@lg:grid-cols-[45%_55%]">
          <Shot photo={sheet.nearbyPhoto} alt={sheet.title} className="h-56 @lg:h-full" />
          <div className="flex min-w-0 flex-col p-6 @lg:p-[3.6cqw]">
            <Eyebrow>Location</Eyebrow>
            <h2 className="mt-1 text-2xl font-black @lg:mt-[0.5cqw] @lg:text-[2.8cqw]">Getting around</h2>
            {sheet.address && <p className="mt-1 text-[14px] font-light text-[#5a6489] @lg:line-clamp-1 @lg:text-[1.15cqw]">{sheet.address}</p>}
            {sheet.nearby.length > 0 && (
              <table className="mt-4 w-full table-fixed text-[14px] @lg:mt-[1.6cqw] @lg:text-[1.2cqw]">
                <tbody className="divide-y divide-[#e6e1f3] border-y border-[#e6e1f3]">
                  {sheet.nearby.map((place) => (
                    <tr key={place.name}>
                      <td className="truncate py-2 pr-3 font-bold @lg:py-[0.9cqw]">{place.name}</td>
                      <td className="w-[22%] py-2 text-right font-light whitespace-nowrap text-[#5a6489] @lg:py-[0.9cqw]">{distance(place.km)}</td>
                      <td className="w-[26%] py-2 text-right whitespace-nowrap @lg:py-[0.9cqw]">{place.minutes !== null ? `${place.minutes} min by car` : ""}</td>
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
            <div className="mt-6 flex items-end justify-between gap-4 rounded-xl p-4 @lg:mt-auto @lg:rounded-[1cqw] @lg:p-[1.8cqw]" style={{ backgroundColor: MIST }}>
              <p className="min-w-0 text-lg leading-snug font-bold break-words @lg:line-clamp-2 @lg:text-[1.7cqw]">{sheet.closing}</p>
              <Logo className="h-6 shrink-0 @lg:h-[2cqw]" />
            </div>
          </div>
        </Page>
      </div>
    </div>
  );
}
