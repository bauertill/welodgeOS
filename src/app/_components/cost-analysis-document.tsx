import type { CaSection, CaSnapshot } from "~/lib/cost-analysis";
import { formatDate, formatMoney } from "~/lib/format";

/**
 * A cost analysis laid out as the team's spreadsheets were (doc §4.14): each agreement its own
 * table — property, room type, rooms, check-in, check-out, nights, rate, subtotal — with its
 * charges, totals and payments, then the booking's grand total. The same on the request's tab
 * and on the client's link; no hooks, so either can render it.
 */
const th = "px-3 py-2 text-[11px] font-medium tracking-wide text-white uppercase whitespace-nowrap";
const td = "px-3 py-2 align-top text-[13px]";
const day = (value: string) => formatDate(new Date(`${value}T00:00:00Z`));

export function CostAnalysisDocument({ snapshot, forClient = false }: { snapshot: CaSnapshot; /** On the client's link: no notes meant for the team. */ forClient?: boolean }) {
  return (
    <div className="space-y-7">
      {snapshot.sections.map((section) => (
        <Section key={section.key} section={section} forClient={forClient} />
      ))}
      {snapshot.sections.length > 1 && (
        <section className="bg-brand-50 rounded-xl px-5 py-4 break-inside-avoid">
          <h3 className="text-ink-900 text-[14px] font-semibold">Grand total</h3>
          {snapshot.totals.map((total) => (
            <div key={total.currency} className="mt-2 grid grid-cols-[1fr_auto] gap-x-6 gap-y-0.5 text-[13px]">
              {total.taxCents > 0 && (
                <>
                  <span className="text-ink-700 font-light">Rooms and charges</span>
                  <span className="text-right">{formatMoney(total.netCents, total.currency)}</span>
                  <span className="text-ink-700 font-light">Taxes</span>
                  <span className="text-right">{formatMoney(total.taxCents, total.currency)}</span>
                </>
              )}
              <span className="text-ink-900 font-semibold">
                Total <span className="text-ink-500 text-xs font-light">· {total.roomNights === 1 ? "1 room-night" : `${total.roomNights} room-nights`}</span>
              </span>
              <span className="text-ink-900 text-right text-[15px] font-semibold">{formatMoney(total.grossCents, total.currency)}</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function Section({ section, forClient }: { section: CaSection; forClient: boolean }) {
  const money = (cents: number) => formatMoney(cents, section.currency);
  const pending = section.key.startsWith("pending");
  const changed = section.signedNetCents !== null && section.signedNetCents !== section.netCents;
  const roomCount = section.lines.reduce((sum, line) => sum + line.rooms, 0);
  return (
    <section className="break-inside-avoid">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
        <h3 className="text-ink-900 text-[15px] font-semibold">{section.title}</h3>
        {section.signedOn && <span className="text-ink-500 text-[12px] font-light">signed {day(section.signedOn)}</span>}
        {pending && (
          <span className="text-[12px] font-light text-[#9a6a00]">
            {forClient ? "To be confirmed in an agreement" : "Held for the client, not yet under a signed agreement — sell it under one, or it is missed"}
          </span>
        )}
      </div>
      <div className="overflow-x-auto rounded-xl print:overflow-visible">
        <table className="w-full min-w-[760px] text-left print:min-w-0">
          <thead className={pending ? "bg-[#b58a1b]" : "bg-brand-500"}>
            <tr>
              <th className={th}>Property</th>
              <th className={th}>Room type</th>
              <th className={`${th} text-right`}>Rooms</th>
              <th className={th}>Check-in</th>
              <th className={th}>Check-out</th>
              <th className={`${th} text-right`}>Nights</th>
              <th className={`${th} text-right`}>Rate per night</th>
              <th className={`${th} text-right`}>Subtotal</th>
            </tr>
          </thead>
          <tbody className="divide-ink-200/70 divide-y">
            {section.lines.map((line, index) => (
              <tr key={index}>
                <td className={`${td} text-ink-900 font-medium`}>
                  {line.property}
                  {line.city && <span className="text-ink-500 block text-xs font-light">{line.city}</span>}
                </td>
                <td className={`${td} text-ink-700`}>
                  {line.roomType}
                  {line.note && <span className="block text-xs font-light text-[#9a6a00]">{line.note}</span>}
                </td>
                <td className={`${td} text-right`}>{line.rooms}</td>
                <td className={`${td} whitespace-nowrap`}>{day(line.checkIn)}</td>
                <td className={`${td} whitespace-nowrap`}>{day(line.checkOut)}</td>
                <td className={`${td} text-right`}>
                  {line.nights}
                  {line.rooms > 1 && <span className="text-ink-500 block text-xs font-light">{line.rooms * line.nights} room-nights</span>}
                </td>
                <td className={`${td} text-right whitespace-nowrap`}>{money(line.rateCents)}</td>
                <td className={`${td} text-ink-900 text-right font-medium whitespace-nowrap`}>{money(line.totalCents)}</td>
              </tr>
            ))}
            {section.extras.map((extra, index) => (
              <tr key={`x${index}`}>
                <td className={`${td} text-ink-900 font-medium`}>{extra.name}</td>
                <td className={`${td} text-ink-700`}>{extra.forWhat}</td>
                <td className={`${td} text-right`}>{extra.quantity}</td>
                <td className={`${td} whitespace-nowrap`}>{day(extra.fromDate)}</td>
                <td className={`${td} whitespace-nowrap`}>{day(extra.untilDate)}</td>
                <td className={`${td} text-right`}>
                  {extra.units}
                  {extra.per === "DAY" && <span className="text-ink-500 block text-xs font-light">{extra.units === 1 ? "day" : "days"}</span>}
                </td>
                <td className={`${td} text-right whitespace-nowrap`}>
                  {money(extra.rateCents)}
                  <span className="text-ink-500 block text-xs font-light">each per {extra.per === "DAY" ? "day" : "night"}</span>
                </td>
                <td className={`${td} text-ink-900 text-right font-medium whitespace-nowrap`}>{money(extra.totalCents)}</td>
              </tr>
            ))}
            {/* Services besides the rooms — transfers, a meeting room (doc §4.15, 2026-12-10). */}
            {(section.services ?? []).flatMap((service, s) =>
              service.lines.map((line, index) => (
                <tr key={`s${s}-${index}`}>
                  <td className={`${td} text-ink-900 font-medium`}>{index === 0 ? service.title : ""}</td>
                  <td className={`${td} text-ink-700`}>{line.description}</td>
                  <td className={`${td} text-right`}>{line.quantity}</td>
                  <td className={td} colSpan={2} />
                  <td className={`${td} text-ink-500 text-right text-xs font-light`}>{line.unit}</td>
                  <td className={`${td} text-right whitespace-nowrap`}>
                    {money(line.priceCents)}
                    <span className="text-ink-500 block text-xs font-light">each</span>
                  </td>
                  <td className={`${td} text-ink-900 text-right font-medium whitespace-nowrap`}>{money(line.totalCents)}</td>
                </tr>
              )),
            )}
          </tbody>
          <tfoot className="text-[13px]">
            <tr className="bg-brand-50/70">
              <td className={`${td} text-ink-900 font-semibold`} colSpan={2}>
                Total
              </td>
              <td className={`${td} text-right font-semibold`}>{section.lines.length ? roomCount : ""}</td>
              <td className={td} colSpan={2} />
              <td className={`${td} text-ink-500 text-right text-xs font-light whitespace-nowrap`}>{section.lines.length ? (section.roomNights === 1 ? "1 room-night" : `${section.roomNights} room-nights`) : ""}</td>
              <td className={td} />
              <td className={`${td} text-ink-900 text-right font-semibold whitespace-nowrap`}>{money(section.netCents)}</td>
            </tr>
            {section.taxCents !== null && section.taxCents > 0 && (
              <>
                <tr>
                  <td className={`${td} text-ink-700 text-right font-light`} colSpan={7}>
                    Taxes
                  </td>
                  <td className={`${td} text-right whitespace-nowrap`}>{money(section.taxCents)}</td>
                </tr>
                <tr>
                  <td className={`${td} text-ink-900 text-right font-semibold`} colSpan={7}>
                    Total with taxes
                  </td>
                  <td className={`${td} text-ink-900 text-right font-semibold whitespace-nowrap`}>{money(section.netCents + section.taxCents)}</td>
                </tr>
              </>
            )}
          </tfoot>
        </table>
      </div>
      {changed && !forClient && (
        <p className="mt-2 rounded-lg bg-[#fff6e0] px-3 py-2 text-[12px] font-light text-[#7a5600]">
          Signed at {money(section.signedNetCents!)} — what is under it now comes to {money(section.netCents)} ({section.netCents > section.signedNetCents! ? "+" : "−"}
          {money(Math.abs(section.netCents - section.signedNetCents!))}). The payments below are still worked out from the signed total.
        </p>
      )}
      {section.payments.length > 0 && (
        <table className="mt-3 ml-auto w-full max-w-md text-left text-[13px]">
          <tbody className="divide-ink-200/70 divide-y">
            {section.payments.map((payment, index) => (
              <tr key={index}>
                <td className="text-ink-700 py-1.5 pr-3 font-light">{payment.description}</td>
                <td className="text-ink-500 py-1.5 pr-3 font-light whitespace-nowrap">{day(payment.dueOn)}</td>
                <td className="text-ink-500 py-1.5 pr-3 text-right font-light">{payment.percent}</td>
                <td className="text-ink-900 py-1.5 pr-3 text-right whitespace-nowrap">{payment.amountCents === null ? "—" : money(payment.amountCents)}</td>
                <td className={`py-1.5 text-right text-xs whitespace-nowrap ${payment.status === "PAID" ? "text-[#1f7a4a]" : "text-ink-500"}`}>
                  {payment.status === "PAID" ? `Paid${payment.paidOn ? ` ${day(payment.paidOn)}` : ""}` : "Outstanding"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
