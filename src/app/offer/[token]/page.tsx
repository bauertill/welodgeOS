import { PrintButton } from "~/app/_components/print-button";
import { PhotoGallery, SeeAllMedia } from "~/app/_components/rate-card-media";
import { formatDate, formatMoney } from "~/lib/format";
import { percent } from "~/lib/finance";
import { api } from "~/trpc/server";

/**
 * An offer opened by the client from its link — no sign-in (doc §4.11, the
 * owner 2026-11-27). The rooms we offer them at our rates, how they pay, the
 * cancellation terms and how long it holds; it prints or saves as a PDF.
 * Shared before the contracting: the agreement follows once they agree.
 */
const th = "px-3 py-2.5 text-[11px] font-medium tracking-wide text-white uppercase whitespace-nowrap";
const td = "px-3 py-2.5 align-top text-[13px]";
/** On a phone only the room and its subtotal are columns; the rest is said under the room (2026-12-10). */
const wide = "hidden sm:table-cell";
const phoneOnly = "text-ink-500 mt-0.5 block text-xs font-light sm:hidden";

export const metadata = { title: "Offer — We Lodge", robots: { index: false, follow: false } };

export default async function SharedOfferPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const offer = await api.offer.shared({ token }).catch(() => null);
  if (!offer) {
    return (
      <div className="mx-auto mt-16 max-w-xl rounded-2xl bg-white p-8 text-center">
        <h1 className="text-ink-900 text-lg font-medium">This offer is not shared any more</h1>
        <p className="text-ink-500 mt-2 text-sm font-light">Please ask your contact at We Lodge for the latest one.</p>
      </div>
    );
  }
  const money = (cents: number) => formatMoney(cents, offer.currency);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-4 pt-6 pb-20 sm:px-8 sm:pt-10 print:max-w-none print:p-0">
      <div className="flex justify-end print:hidden">
        <PrintButton label="Save as PDF or print" />
      </div>
      <article className="landscape-page rounded-2xl bg-white px-5 py-7 shadow-[0_1px_3px_rgba(0,0,0,0.06)] sm:px-8 sm:py-9 print:rounded-none print:px-0 print:py-0 print:shadow-none">
        <header className="border-ink-200/70 flex flex-wrap items-start justify-between gap-6 border-b pb-6">
          <div>
            <p className="text-brand-700 text-[11px] font-medium tracking-[0.18em] uppercase">Offer</p>
            <h1 className="text-ink-900 mt-1 text-2xl font-semibold">{offer.event?.name ?? "Accommodation"}</h1>
            <p className="text-ink-500 mt-1 text-sm font-light">
              {[`Prepared for ${offer.clientName}`, `on ${formatDate(offer.madeOn)}`, offer.preparedBy ? `by ${offer.preparedBy}` : null].filter(Boolean).join(" ")}
            </p>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- an SVG needs no optimisation */}
          <img src="/welodge-logo.svg" alt="We Lodge" width={784} height={146} className="mt-1 h-7 w-auto shrink-0" />
        </header>

        {offer.choices ? (
          <>
            {/* Options the client chooses between — never added together (2026-12-04); with what is in every option first (2026-12-18). */}
            <p className="bg-brand-50 text-ink-900 mt-6 rounded-xl px-5 py-3 text-[14px] font-medium">
              {offer.choices.length} options — choose one.{" "}
              {offer.included ? "Each comes with the accommodation included in every option." : "Each has its own rooms, rates and total."}
            </p>
            {offer.included && (
              <section className="mt-6 break-inside-avoid">
                <h2 className="text-ink-900 mb-2 text-[15px] font-semibold">Included in every option</h2>
                <Rates
                  lines={offer.lines.filter((line) => line.fixed)}
                  extras={offer.extras.filter((extra) => !extra.optionPropertyId)}
                  totalCents={offer.included.cents}
                  label="Included"
                  currency={offer.currency}
                />
              </section>
            )}
            {/* The options side by side, to compare (2026-12-18). */}
            <div className={`mt-6 grid gap-3 ${offer.choices.length === 2 ? "sm:grid-cols-2 print:grid-cols-2" : "sm:grid-cols-3 print:grid-cols-3"}`}>
              {offer.choices.map((choice) => (
                <div key={choice.propertyId} className="border-brand-200 rounded-xl border px-4 py-3 break-inside-avoid">
                  <p className="text-brand-700 text-[12px] font-semibold tracking-wide uppercase">{choice.title}</p>
                  <p className="text-ink-900 text-[15px] font-semibold">{choice.propertyName}</p>
                  {offer.included && (
                    <p className="text-ink-500 mt-1 text-[13px] font-light">
                      This option {money(choice.subtotalCents)} + included {money(offer.included.cents)}
                    </p>
                  )}
                  <p className="text-ink-700 mt-1 text-[13px]">
                    {offer.included ? "Total with included accommodation" : "Total"}
                    <span className="text-ink-900 block text-[18px] font-semibold">{money(choice.totalCents)}</span>
                  </p>
                </div>
              ))}
            </div>
            {offer.choices.map((choice) => (
              <section key={choice.propertyId} className="mt-6 break-inside-avoid">
                <h2 className="text-ink-900 mb-2 text-[15px] font-semibold">
                  {choice.title} — {choice.propertyName}
                  {(() => {
                    const city = offer.lines.find((line) => line.propertyId === choice.propertyId)?.city;
                    return city ? <span className="text-ink-500 ml-2 text-[13px] font-light">{city}</span> : null;
                  })()}
                </h2>
                <Rates
                  lines={offer.lines.filter((line) => !line.fixed && line.propertyId === choice.propertyId)}
                  // Its own charges — and, with nothing included in every option, those for every option too, as before.
                  extras={offer.extras.filter((extra) => extra.optionPropertyId === choice.propertyId || (!offer.included && !extra.optionPropertyId))}
                  totalCents={offer.included ? choice.subtotalCents : choice.totalCents}
                  label={offer.included ? `${choice.title}` : `${choice.title} total`}
                  oneProperty
                  currency={offer.currency}
                />
                {offer.included && (
                  <p className="text-ink-900 mt-2 text-right text-[15px] font-semibold">
                    Total with included accommodation: {money(choice.totalCents)}
                  </p>
                )}
                {choice.inclusions.length > 0 && (
                  <p className="text-ink-700 mt-2 text-[13px] font-light">
                    <span className="text-ink-900 font-medium">The rate includes: </span>
                    {choice.inclusions.join(" · ")}
                  </p>
                )}
              </section>
            ))}
          </>
        ) : (
          <section className="mt-6">
            <h2 className="text-ink-900 mb-2 text-[15px] font-semibold">{wordsFor(offer.lines).title}</h2>
            <Rates lines={offer.lines} extras={offer.extras} totalCents={offer.totalCents ?? 0} label="Total" currency={offer.currency} />
          </section>
        )}

        <div className="mt-6 grid gap-6 sm:grid-cols-2 print:grid-cols-2">
          {offer.payments.length > 0 && (
            <section className="break-inside-avoid">
              <h2 className="text-ink-900 mb-2 text-[15px] font-semibold">Payments</h2>
              <table className="w-full text-left">
                {/* With options: the amount for each, side by side (2026-12-18). */}
                {offer.choices && (
                  <thead>
                    <tr className="text-ink-500 text-[11px] tracking-wide uppercase">
                      <th className={`${td} pl-0 font-medium`} />
                      <th className={`${td} font-medium`} />
                      {offer.choices.map((choice) => (
                        <th key={choice.letter} className={`${td} pr-0 text-right font-medium whitespace-nowrap`}>
                          Option {choice.letter}
                        </th>
                      ))}
                    </tr>
                  </thead>
                )}
                <tbody className="divide-ink-200/70 divide-y">
                  {offer.payments.map((payment, index) => (
                    <tr key={index}>
                      <td className={`${td} text-ink-700 pl-0`}>{payment.onSignature ? "On signature" : `By ${formatDate(payment.dueOn!)}`}</td>
                      <td className={`${td} text-right`}>{percent(payment.percentBasisPoints)}</td>
                      {offer.choices && payment.byOption ? (
                        offer.choices.map((choice) => (
                          <td key={choice.letter} className={`${td} text-ink-900 pr-0 text-right font-medium whitespace-nowrap`}>
                            {money(payment.byOption![choice.letter] ?? 0)}
                          </td>
                        ))
                      ) : (
                        <td className={`${td} text-ink-900 pr-0 text-right font-medium whitespace-nowrap`}>{payment.amountCents === null ? "of the option chosen" : money(payment.amountCents)}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {offer.cancellations.length > 0 && (
            <section className="break-inside-avoid">
              <h2 className="text-ink-900 mb-2 text-[15px] font-semibold">Cancellation</h2>
              <ul className="text-ink-700 space-y-1 text-[13px] font-light">
                {offer.cancellations.map((line, index) => (
                  <li key={index}>{line.charAt(0).toUpperCase() + line.slice(1)}</li>
                ))}
              </ul>
            </section>
          )}
          {!offer.choices && offer.inclusions.length > 0 && (
            <section className="break-inside-avoid">
              <h2 className="text-ink-900 mb-2 text-[15px] font-semibold">The rates include</h2>
              <ul className="text-ink-700 list-inside list-disc space-y-0.5 text-[13px] font-light">
                {offer.inclusions.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            </section>
          )}
          {offer.conditions.length > 0 && (
            <section className="break-inside-avoid">
              <h2 className="text-ink-900 mb-2 text-[15px] font-semibold">Special conditions</h2>
              <ul className="text-ink-700 list-inside list-disc space-y-0.5 text-[13px] font-light">
                {offer.conditions.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {/* Each property's photos and video, as on its rate card (the owner, 2026-12-18). */}
        {offer.media.length > 0 && (
          <section className="mt-8">
            <h2 className="text-ink-900 mb-2 text-[15px] font-semibold">{offer.media.length === 1 ? "The property" : "The properties"}</h2>
            <div className="space-y-5">
              {offer.media.map((property) => {
                const choice = offer.choices?.find((one) => one.propertyId === property.propertyId);
                const included = offer.choices && !choice;
                return (
                  <div key={property.propertyId} className="border-ink-200/70 rounded-xl border px-5 py-4 break-inside-avoid">
                    {(choice ?? included) && (
                      <p className="text-brand-700 text-[11px] font-semibold tracking-wide uppercase">{choice ? choice.title : "Included in every option"}</p>
                    )}
                    <p className="text-ink-900 text-[15px] font-semibold">
                      {property.name}
                      {property.city && <span className="text-ink-500 ml-2 text-[13px] font-light">{property.city}</span>}
                    </p>
                    <PhotoGallery photos={property.photos} name={property.name} />
                    {property.video && (
                      <div className="relative mt-4 aspect-video overflow-hidden rounded-xl bg-black print:hidden">
                        <iframe src={property.video} title={`Video of ${property.name}`} allow="encrypted-media; picture-in-picture" allowFullScreen className="absolute inset-0 h-full w-full" />
                      </div>
                    )}
                    <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
                      {property.videoUrl && (
                        <a href={property.videoUrl} target="_blank" rel="noreferrer" className={`text-brand-700 hover:underline ${property.video ? "hidden print:inline" : ""}`}>
                          Watch the video ↗<span className="hidden print:inline"> {property.videoUrl}</span>
                        </a>
                      )}
                      {property.allMedia.length > 0 && <SeeAllMedia media={property.allMedia} name={property.name} />}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <section className="bg-brand-50/70 mt-6 rounded-xl px-5 py-4 break-inside-avoid">
          <p className="text-ink-900 text-[14px] font-medium">
            {offer.status === "OPEN" ? `This offer holds until ${formatDate(offer.validUntil)}.` : "This offer has been accepted."}
          </p>
          <p className="text-ink-700 mt-1 text-[13px] font-light">
            {offer.status === "OPEN"
              ? "Once you are happy with it, tell your contact at We Lodge — we then send the agreement to sign, with these rooms, rates and terms."
              : "The signed agreement sets out the rooms, rates and terms."}
          </p>
          <p className="text-ink-500 mt-2 text-[11px] font-light">Rates per {wordsFor(offer.lines).many === "units" ? "unit" : wordsFor(offer.lines).many === "rooms" ? "room" : "room or unit"} per night in {offer.currency}. Subject to the agreement. We Lodge · welodge.net</p>
        </section>
      </article>
    </div>
  );
}

type Shared = NonNullable<Awaited<ReturnType<typeof api.offer.shared>>>;

/** "room" or "unit" for one line: apartments and houses are offered by the unit (the owner, 2026-12-18). */
const unitOf = (line: { apartment: boolean }, count: number) => (line.apartment ? (count === 1 ? "unit" : "units") : count === 1 ? "room" : "rooms");

/**
 * The table's words (the owner, 2026-12-18: "here we are proposing apartments, it shouldn't say room
 * type, it should say apartments, and rooms should be units"): all apartments, all rooms, or both.
 */
function wordsFor(lines: { apartment: boolean }[]) {
  const apartments = lines.some((line) => line.apartment);
  const rooms = lines.some((line) => !line.apartment);
  if (apartments && !rooms) return { title: "Apartments and rates", type: "Apartment", count: "Units", rate: "Per unit per night", many: "units", nights: "unit-nights" };
  if (apartments && rooms)
    return { title: "Rooms, apartments and rates", type: "Room / apartment", count: "Rooms / units", rate: "Per room or unit per night", many: "rooms and units", nights: "nights in all" };
  return { title: "Rooms and rates", type: "Room type", count: "Rooms", rate: "Per room per night", many: "rooms", nights: "room-nights" };
}

/** The rooms and charges of an offer — or of one of its options — with their total. */
/**
 * One option's table leaves the property out of its rows — the option's title
 * names it (the owner, 2026-12-04: "mentioning the property 3 times over").
 */
function Rates({ lines, extras, totalCents, label, currency, oneProperty = false }: { lines: Shared["lines"]; extras: Shared["extras"]; totalCents: number; label: string; currency: string; oneProperty?: boolean }) {
  const money = (cents: number) => formatMoney(cents, currency);
  const words = wordsFor(lines);
  return (
          <div className="overflow-x-auto rounded-xl print:overflow-visible">
            <table className="w-full text-left sm:min-w-[720px] print:min-w-0">
              <thead className="bg-brand-500">
                <tr>
                  {!oneProperty && <th className={`${th} ${wide}`}>Property</th>}
                  <th className={th}>{words.type}</th>
                  <th className={`${th} ${wide} text-right`}>{words.count}</th>
                  <th className={`${th} ${wide}`}>Check-in</th>
                  <th className={`${th} ${wide}`}>Check-out</th>
                  <th className={`${th} ${wide} text-right`}>Nights</th>
                  <th className={`${th} ${wide} text-right`}>{words.rate}</th>
                  <th className={`${th} text-right`}>Subtotal</th>
                </tr>
              </thead>
              <tbody className="divide-ink-200/70 divide-y">
                {lines.map((line) => (
                  <tr key={line.id}>
                    {!oneProperty && (
                      <td className={`${td} ${wide} text-ink-900 font-medium`}>
                        {line.property}
                        {line.city && <span className="text-ink-500 block text-xs font-light">{line.city}</span>}
                      </td>
                    )}
                    <td className={`${td} ${oneProperty ? "text-ink-900 font-medium" : "text-ink-700"}`}>
                      {!oneProperty && <span className="text-ink-900 block font-medium sm:hidden">{line.property}</span>}
                      {line.roomType}
                      <span className={phoneOnly}>
                        {line.rooms} {unitOf(line, line.rooms)} · {formatDate(line.checkIn)} – {formatDate(line.checkOut)} · {line.nights} {line.nights === 1 ? "night" : "nights"} · {money(line.rateCents)} per{" "}
                        {unitOf(line, 1)} per night
                      </span>
                    </td>
                    <td className={`${td} ${wide} text-right`}>{line.rooms}</td>
                    <td className={`${td} ${wide} whitespace-nowrap`}>{formatDate(line.checkIn)}</td>
                    <td className={`${td} ${wide} whitespace-nowrap`}>{formatDate(line.checkOut)}</td>
                    <td className={`${td} ${wide} text-right`}>
                      {line.nights}
                      {line.rooms > 1 && (
                        <span className="text-ink-500 block text-xs font-light">
                          {line.roomNights} {unitOf(line, 1)}-nights
                        </span>
                      )}
                    </td>
                    <td className={`${td} ${wide} text-right whitespace-nowrap`}>{money(line.rateCents)}</td>
                    <td className={`${td} text-ink-900 text-right font-medium whitespace-nowrap`}>{money(line.totalCents)}</td>
                  </tr>
                ))}
                {/* Parking and other charges besides the rooms (2026-12-01). */}
                {extras.map((extra) => (
                  <tr key={extra.id}>
                    {!oneProperty && <td className={`${td} ${wide} text-ink-900 font-medium`}>{extra.name}</td>}
                    <td className={`${td} ${oneProperty ? "text-ink-900 font-medium" : "text-ink-700"}`}>
                      <span className={oneProperty ? "" : "text-ink-900 font-medium sm:hidden"}>{extra.name}</span>
                      {extra.forWhat && <span className={oneProperty ? "text-ink-500 block text-xs font-light" : "block sm:inline"}>{extra.forWhat}</span>}
                      <span className={phoneOnly}>
                        {extra.quantity} · {formatDate(extra.fromDate)} – {formatDate(extra.untilDate)} · {money(extra.rateCents)} each per {extra.per === "DAY" ? "day" : "night"}
                      </span>
                    </td>
                    <td className={`${td} ${wide} text-right`}>{extra.quantity}</td>
                    <td className={`${td} ${wide} whitespace-nowrap`}>{formatDate(extra.fromDate)}</td>
                    <td className={`${td} ${wide} whitespace-nowrap`}>{formatDate(extra.untilDate)}</td>
                    <td className={`${td} ${wide} text-right`}>
                      {extra.units}
                      {extra.per === "DAY" && <span className="text-ink-500 block text-xs font-light">{extra.units === 1 ? "day" : "days"}</span>}
                    </td>
                    <td className={`${td} ${wide} text-right whitespace-nowrap`}>
                      {money(extra.rateCents)}
                      <span className="text-ink-500 block text-xs font-light">each per {extra.per === "DAY" ? "day" : "night"}</span>
                    </td>
                    <td className={`${td} text-ink-900 text-right font-medium whitespace-nowrap`}>{money(extra.totalCents)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-brand-50">
                  <td className={`${td} text-ink-900 font-semibold`}>
                    {label}
                    <span className={phoneOnly}>
                      {lines.reduce((sum, line) => sum + line.rooms, 0)} {words.many} · {lines.reduce((sum, line) => sum + line.roomNights, 0)} {words.nights}
                    </span>
                  </td>
                  {!oneProperty && <td className={`${td} ${wide}`} />}
                  <td className={`${td} ${wide} text-right font-semibold`}>{lines.reduce((sum, line) => sum + line.rooms, 0)}</td>
                  <td className={`${td} ${wide}`} colSpan={2} />
                  <td className={`${td} ${wide} text-right`}>
                    <span className="text-ink-500 text-xs font-light whitespace-nowrap">
                      {lines.reduce((sum, line) => sum + line.roomNights, 0)} {words.nights}
                    </span>
                  </td>
                  <td className={`${td} ${wide}`} />
                  <td className={`${td} text-ink-900 text-right text-[15px] font-semibold whitespace-nowrap`}>{money(totalCents)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
  );
}
