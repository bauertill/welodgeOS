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
  /** The photos and video of the properties these lines are at, in their order. */
  const mediaOf = (lines: { propertyId: string }[]) => offer.media.filter((one) => lines.some((line) => line.propertyId === one.propertyId));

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
                {mediaOf(offer.lines.filter((line) => line.fixed)).map((property, _, all) => (
                  <PropertyMedia key={property.propertyId} media={property} named={all.length > 1} />
                ))}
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
                {mediaOf(offer.lines.filter((line) => line.propertyId === choice.propertyId)).map((property) => (
                  <PropertyMedia key={property.propertyId} media={property} />
                ))}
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
            {/* No "Rooms and rates" / "Apartments and rates" title (the owner, 2026-12-18: "this title must go"). */}
            {/* Several properties: each with its photos, video and rates, as on a rate card (the owner, 2026-12-18). */}
            {mediaOf(offer.lines).length > 0 && new Set(offer.lines.map((line) => line.propertyId)).size > 1 ? (
              <>
                {[...new Set(offer.lines.map((line) => line.propertyId))].map((propertyId) => {
                  const own = offer.lines.filter((line) => line.propertyId === propertyId);
                  return (
                    <div key={propertyId} className="mt-5 break-inside-avoid first:mt-0">
                      <h3 className="text-ink-900 text-[14px] font-semibold">
                        {own[0]!.property}
                        {own[0]!.city && <span className="text-ink-500 ml-2 text-[13px] font-light">{own[0]!.city}</span>}
                      </h3>
                      {mediaOf(own).map((property) => (
                        <PropertyMedia key={property.propertyId} media={property} />
                      ))}
                      <div className="mt-3">
                        <Rates lines={own} extras={[]} totalCents={own.reduce((sum, line) => sum + line.totalCents, 0)} label="Subtotal" oneProperty currency={offer.currency} />
                      </div>
                    </div>
                  );
                })}
                {offer.extras.length > 0 && (
                  <div className="mt-5 break-inside-avoid">
                    <h3 className="text-ink-900 mb-3 text-[14px] font-semibold">Other charges</h3>
                    <Rates lines={[]} extras={offer.extras} totalCents={offer.extras.reduce((sum, extra) => sum + extra.totalCents, 0)} label="Subtotal" oneProperty currency={offer.currency} />
                  </div>
                )}
                <p className="bg-brand-50 text-ink-900 mt-4 flex justify-between rounded-xl px-3 py-3 text-[15px] font-semibold">
                  <span>Total</span>
                  <span>{money(offer.totalCents ?? 0)}</span>
                </p>
              </>
            ) : (
              <>
                {mediaOf(offer.lines).map((property) => (
                  <PropertyMedia key={property.propertyId} media={property} />
                ))}
                <div className={mediaOf(offer.lines).length ? "mt-4" : ""}>
                  <Rates lines={offer.lines} extras={offer.extras} totalCents={offer.totalCents ?? 0} label="Total" currency={offer.currency} />
                </div>
              </>
            )}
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
              <ul className="text-ink-700 list-outside list-disc space-y-0.5 pl-4 text-[13px] font-light">
                {offer.inclusions.map((line, index) => (
                  <li key={index}>
                    <Linked text={line} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {/* Across the whole page, not half of it (the owner, 2026-12-18: "would look better if the lines ran longer"). */}
          {offer.conditions.length > 0 && (
            <section className="sm:col-span-2 print:col-span-2">
              <h2 className="text-ink-900 mb-2 text-[15px] font-semibold">Special conditions</h2>
              <ul className="text-ink-700 list-outside list-disc space-y-1 pl-4 text-[13px] font-light">
                {offer.conditions.map((line, index) => (
                  <li key={index}>
                    <Linked text={line} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <section className="bg-brand-50/70 mt-6 rounded-xl px-5 py-4 break-inside-avoid">
          <p className="text-ink-900 text-[14px] font-medium">
            {offer.status === "OPEN" ? `This offer is valid until ${formatDate(offer.validUntil)}.` : "This offer has been accepted."}
          </p>
          {/* No block — first come, first served (the owner, 2026-12-18: "add at the bottom that there is no block. subject to availability"). */}
          {offer.status === "OPEN" && (
            <p className="text-ink-900 mt-1 text-[13px]">
              {offer.reserved
                ? `The rooms are reserved for you until ${formatDate(offer.validUntil)}.`
                : "The rooms are not reserved or blocked for you: they are subject to availability at the time the agreement is signed, on a first come, first served basis."}
            </p>
          )}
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

/**
 * A line of the terms with its links clickable (2026-12-18): "[Video tour](https://…)" shows as
 * *Video tour ↗*, a bare address as a link. On paper the address is printed after the name.
 */
function Linked({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  const pattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s)]+)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    parts.push(text.slice(last, match.index));
    const url = match[2] ?? match[3]!;
    const label = match[1];
    parts.push(
      <a key={match.index} href={url} target="_blank" rel="noreferrer" className={`text-brand-700 font-normal hover:underline ${label ? "" : "break-all"}`}>
        {label ? `${label} ↗` : url}
        {label && <span className="text-ink-500 hidden print:inline"> ({url})</span>}
      </a>,
    );
    last = match.index + match[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}

/** A property's photos and video with its rates, as on a rate card (the owner, 2026-12-18). */
function PropertyMedia({ media, named = false }: { media: Shared["media"][number]; named?: boolean }) {
  return (
    <div className="mb-4">
      {named && <p className="text-ink-900 mt-3 text-[14px] font-medium">{media.name}</p>}
      <PhotoGallery photos={media.photos} name={media.name} />
      {media.video && (
        <div className="relative mt-3 aspect-video overflow-hidden rounded-xl bg-black print:hidden">
          <iframe src={media.video} title={`Video of ${media.name}`} allow="encrypted-media; picture-in-picture" allowFullScreen className="absolute inset-0 h-full w-full" />
        </div>
      )}
      {(media.videoUrl ?? media.allMedia.length > 0) && (
        <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
          {media.videoUrl && (
            <a href={media.videoUrl} target="_blank" rel="noreferrer" className={`text-brand-700 hover:underline ${media.video ? "hidden print:inline" : ""}`}>
              Watch the video ↗<span className="hidden print:inline"> {media.videoUrl}</span>
            </a>
          )}
          {media.allMedia.length > 0 && <SeeAllMedia media={media.allMedia} name={media.name} />}
        </p>
      )}
    </div>
  );
}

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
  // Charges only (2026-12-18): "Charge", "Quantity", "Rate each".
  const words = lines.length ? wordsFor(lines) : { ...wordsFor(lines), type: "Charge", count: "Quantity", rate: "Rate each" };
  return (
          <div className="overflow-x-auto rounded-xl print:overflow-visible">
            <table className="w-full text-left sm:min-w-[720px] print:min-w-0">
              <thead className="bg-brand-500">
                <tr>
                  {!oneProperty && <th className={`${th} ${wide}`}>Property</th>}
                  <th className={th}>{words.type}</th>
                  <th className={`${th} ${wide} text-right`}>{words.count}</th>
                  <th className={`${th} ${wide}`}>{lines.length ? "Check-in" : "From"}</th>
                  <th className={`${th} ${wide}`}>{lines.length ? "Check-out" : "Until"}</th>
                  <th className={`${th} ${wide} text-right`}>{lines.length ? "Nights" : "Nights / days"}</th>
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
                    {lines.length > 0 && (
                      <span className={phoneOnly}>
                        {lines.reduce((sum, line) => sum + line.rooms, 0)} {words.many} · {lines.reduce((sum, line) => sum + line.roomNights, 0)} {words.nights}
                      </span>
                    )}
                  </td>
                  {!oneProperty && <td className={`${td} ${wide}`} />}
                  <td className={`${td} ${wide} text-right font-semibold`}>{lines.length > 0 && lines.reduce((sum, line) => sum + line.rooms, 0)}</td>
                  <td className={`${td} ${wide}`} colSpan={2} />
                  <td className={`${td} ${wide} text-right`}>
                    {lines.length > 0 && (
                      <span className="text-ink-500 text-xs font-light whitespace-nowrap">
                        {lines.reduce((sum, line) => sum + line.roomNights, 0)} {words.nights}
                      </span>
                    )}
                  </td>
                  <td className={`${td} ${wide}`} />
                  <td className={`${td} text-ink-900 text-right text-[15px] font-semibold whitespace-nowrap`}>{money(totalCents)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
  );
}
