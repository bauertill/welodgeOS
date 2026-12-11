"use client";

import { useState } from "react";

import { parseDay } from "~/lib/dates";
import { formatDate } from "~/lib/format";
import { guestName, isNamed, isToBeConfirmed, type ListChange, type SubmittedStay } from "~/lib/rooming";

/**
 * A submitted version as a timeline (Ami, 2026-12-11: "something easy to visualize the whole stay
 * per unit and what was updated"): per property, a bar per room across the booking, each stay a
 * block — the guests and their dates — new or changed since the version before outlined; the
 * nights nobody is in, with why (early check-out, empty a while, or no reason given); nights
 * outside the booking marked; stays taken out listed under their room.
 */

type Room = { slotId: string; slotNumber: number; unitNumber: string | null; category: string; booked: { checkIn: string; checkOut: string }[] };
export type TimelineProperty = { id: string; name: string; rooms: Room[] };

const DAY = 86_400_000;
const time = (day: string) => parseDay(day).getTime();
const short = (day: string) => formatDate(parseDay(day)).replace(/ \d{4}$/, "");
const span = (from: string, to: string) => `${short(from)} – ${short(to)}`;
const next = (day: string) => new Date(time(day) + DAY).toISOString().slice(0, 10);

type Block = { from: string; to: string };
/** The nights of `runs` not inside any of `cover`, as runs. */
function uncovered(runs: Block[], cover: Block[]): Block[] {
  const out: Block[] = [];
  for (const run of runs) {
    let at = run.from;
    for (const one of [...cover].sort((a, b) => a.from.localeCompare(b.from))) {
      if (one.to <= at || one.from >= run.to) continue;
      if (one.from > at) out.push({ from: at, to: one.from < run.to ? one.from : run.to });
      if (one.to > at) at = one.to;
    }
    if (at < run.to) out.push({ from: at, to: run.to });
  }
  return out;
}

export function VersionTimeline({ version, previous, properties, client }: { version: { number: number; stays: SubmittedStay[]; changes: ListChange[] }; previous: number | null; properties: TimelineProperty[]; client: string }) {
  const [changedOnly, setChangedOnly] = useState(false);
  const names = [...new Set([...version.stays.map((stay) => stay.property), ...version.changes.map((change) => change.property)])].sort();
  return (
    <div className="space-y-8">
      {names.map((name) => {
        const property = properties.find((one) => one.name === name);
        const stays = version.stays.filter((stay) => stay.property === name);
        const changes = version.changes.filter((change) => change.property === name);
        const slots = [...new Set([...(property?.rooms.map((room) => room.slotId) ?? []), ...stays.map((stay) => stay.slotId)])];
        const rooms = slots
          .map((slotId) => {
            const room = property?.rooms.find((one) => one.slotId === slotId);
            const stay = stays.find((one) => one.slotId === slotId);
            return { slotId, label: room ? `Room ${room.slotNumber}${room.unitNumber ? ` · No. ${room.unitNumber}` : ""} · ${room.category}` : (stay?.room ?? "A room"), slotNumber: room?.slotNumber ?? stay?.slotNumber ?? 0, booked: (room?.booked ?? []).map((run) => ({ from: run.checkIn, to: run.checkOut })) };
          })
          .sort((a, b) => a.slotNumber - b.slotNumber);
        const all = [...rooms.flatMap((room) => room.booked), ...stays.map((stay) => ({ from: stay.checkIn, to: stay.checkOut }))];
        if (!all.length) return null;
        const start = all.reduce((min, one) => (one.from < min ? one.from : min), all[0]!.from);
        const end = all.reduce((max, one) => (one.to > max ? one.to : max), all[0]!.to);
        const width = time(end) - time(start) || DAY;
        const at = (day: string) => ((time(day) - time(start)) / width) * 100;
        const counted = (kind: ListChange["kind"]) => changes.filter((change) => change.kind === kind).length;
        const touched = new Set(changes.map((change) => change.slotId));
        const shown = changedOnly ? rooms.filter((room) => touched.has(room.slotId)) : rooms;
        const bookingStart = rooms.flatMap((room) => room.booked).reduce<string | null>((min, run) => (!min || run.from < min ? run.from : min), null);
        const bookingEnd = rooms.flatMap((room) => room.booked).reduce<string | null>((max, run) => (!max || run.to > max ? run.to : max), null);
        return (
          <section key={name}>
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="text-brand-700 text-[11px] font-semibold tracking-wide uppercase">{client}</p>
                <h3 className="text-ink-900 text-lg font-semibold">{name}</h3>
              </div>
              <p className="text-ink-500 text-xs font-light">
                Version {version.number}
                {previous ? ` · changes since version ${previous} outlined` : " · the first"}
              </p>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5 text-xs">
                <span className={`rounded-full px-2.5 py-0.5 ${counted("new") ? "bg-[#dcf5e7] text-[#0a6b3d]" : "bg-ink-100 text-ink-500"}`}>{counted("new")} new</span>
                <span className={`rounded-full px-2.5 py-0.5 ${counted("changed") ? "bg-[#fde3c4] text-[#8a4b00]" : "bg-ink-100 text-ink-500"}`}>{counted("changed")} changed</span>
                <span className={`rounded-full px-2.5 py-0.5 ${counted("removed") ? "bg-[#fbd5dc] text-[#8f1d35]" : "bg-ink-100 text-ink-500"}`}>{counted("removed")} taken out</span>
              </div>
              {previous && touched.size > 0 && (
                <label className="text-ink-600 flex items-center gap-1.5 text-xs">
                  <input type="checkbox" checked={changedOnly} onChange={(e) => setChangedOnly(e.target.checked)} />
                  Show changed rooms only
                </label>
              )}
            </div>
            {bookingStart && bookingEnd && (
              <div className="text-ink-500 relative mt-2 h-4 text-[11px]">
                <span className="absolute" style={{ left: `${at(bookingStart)}%` }}>
                  ▼ Booking starts {short(bookingStart)}
                </span>
                <span className="absolute -translate-x-full whitespace-nowrap" style={{ left: `${at(bookingEnd)}%` }}>
                  Booking ends {short(bookingEnd)} ▼
                </span>
              </div>
            )}
            <div className="divide-ink-100 border-ink-100 mt-1 divide-y border-t">
              {shown.map((room) => {
                const theirs = stays.filter((stay) => stay.slotId === room.slotId).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
                const mine = changes.filter((change) => change.slotId === room.slotId);
                const kindOf = (stayId: string) => mine.find((change) => change.stayId === stayId && change.kind !== "removed")?.kind ?? null;
                const removed = mine.filter((change) => change.kind === "removed");
                const added = mine.filter((change) => change.kind === "new").length;
                const changed = mine.filter((change) => change.kind === "changed").length;
                // Nobody in these booked nights — and why, from the stay before.
                const gaps = uncovered(room.booked, theirs.map((stay) => ({ from: stay.checkIn, to: stay.checkOut })));
                const outside = theirs.flatMap((stay) => uncovered([{ from: stay.checkIn, to: stay.checkOut }], room.booked));
                const reasonOf = (gap: Block) => theirs.filter((stay) => stay.checkOut <= gap.from).at(-1)?.endReason ?? null;
                return (
                  <div key={room.slotId} className="py-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-ink-900 text-[13px] font-medium">{room.label}</p>
                      <p className={`text-xs ${added ? "font-medium text-[#0a6b3d]" : changed ? "font-medium text-[#b45309]" : removed.length ? "font-medium text-[#a3243f]" : "text-ink-400"}`}>
                        {[added && `${added} new stay${added === 1 ? "" : "s"}`, changed && `${changed} changed`, removed.length && `${removed.length} taken out`].filter(Boolean).join(" · ") || "No change"}
                      </p>
                    </div>
                    <div className="relative mt-1 h-12 overflow-hidden rounded-md" style={{ background: "repeating-linear-gradient(135deg, #f3f3f3 0 4px, #e6e6e6 4px 8px)" }} aria-label={`${room.label}: the booking and who stays`}>
                      {room.booked.map((run) => (
                        <div key={run.from} className="border-ink-200 absolute inset-y-0 border-x bg-white" style={{ left: `${at(run.from)}%`, width: `${at(run.to) - at(run.from)}%` }} />
                      ))}
                      {gaps.map((gap) => {
                        const reason = reasonOf(gap);
                        const tone = reason === "EARLY_DEPARTURE" ? "bg-[#e3f6ec] text-[#0a6b3d]" : reason === "GAP" ? "bg-ink-100 text-ink-600" : "bg-[#fdecef] text-[#a3243f]";
                        return (
                          <div key={`gap-${gap.from}`} title={`No one · ${span(gap.from, gap.to)}`} className={`absolute inset-y-0 flex items-center overflow-hidden px-1.5 text-[11px] ${tone}`} style={{ left: `${at(gap.from)}%`, width: `${at(gap.to) - at(gap.from)}%` }}>
                            <span className="truncate">{reason === "EARLY_DEPARTURE" ? "Out" : reason === "GAP" ? "Empty" : "No one"}</span>
                          </div>
                        );
                      })}
                      {theirs.map((stay) => {
                        const who = stay.guests.map(guestName).filter(Boolean).join(", ");
                        const nobody = !stay.guests.some(isNamed);
                        const tbc = nobody && stay.guests.some((guest) => isToBeConfirmed(guestName(guest)));
                        const empty = nobody && !tbc;
                        const kind = kindOf(stay.stayId);
                        const tone = empty ? "bg-ink-100 text-ink-600" : tbc ? "bg-[#fbe9d4] text-[#7a4a00]" : "bg-[#ebe8fc] text-[#33247e]";
                        const ring = kind === "new" ? "ring-2 ring-inset ring-[#1f9a5c]" : kind === "changed" ? "ring-2 ring-inset ring-[#e08a1e]" : "";
                        return (
                          <div
                            key={stay.stayId}
                            title={`${who || "No one"} · ${span(stay.checkIn, stay.checkOut)}${stay.notes ? ` · ${stay.notes}` : ""}`}
                            className={`absolute inset-y-0 overflow-hidden border-x border-white px-1.5 py-1 ${tone} ${ring}`}
                            style={{ left: `${at(stay.checkIn)}%`, width: `${at(stay.checkOut) - at(stay.checkIn)}%` }}
                          >
                            <p className="flex items-center gap-1 truncate text-[12px] leading-tight font-medium">
                              <span className="truncate">{who || "No one"}</span>
                              {kind && <span className={`shrink-0 rounded px-1 text-[9px] font-bold text-white uppercase ${kind === "new" ? "bg-[#1f9a5c]" : "bg-[#e08a1e]"}`}>{kind === "new" ? "New" : "Changed"}</span>}
                            </p>
                            <p className="truncate text-[11px] leading-tight opacity-80">
                              {span(stay.checkIn, stay.checkOut)}
                              {stay.notes ? ` · ${stay.notes}` : ""}
                            </p>
                          </div>
                        );
                      })}
                      {outside.map((run) => (
                        <div key={`out-${run.from}`} className="absolute bottom-0 h-1.5 bg-[#e8952a]" style={{ left: `${at(run.from)}%`, width: `${at(run.to) - at(run.from)}%` }} />
                      ))}
                    </div>
                    <div className="mt-1 space-y-0.5 text-[11px]">
                      {gaps.map((gap) => {
                        const reason = reasonOf(gap);
                        return (
                          <p key={`why-${gap.from}`} className={reason === "EARLY_DEPARTURE" ? "text-[#0a6b3d]" : reason === "GAP" ? "text-ink-500" : "text-[#a3243f]"}>
                            {reason === "EARLY_DEPARTURE" ? `Early check-out · free ${span(gap.from, gap.to)}` : reason === "GAP" ? `Empty a while · ${span(gap.from, gap.to)}` : `No one · ${span(gap.from, gap.to)} · reason not given`}
                          </p>
                        );
                      })}
                      {outside.map((run) => (
                        <p key={`outside-${run.from}`} className="text-[#8a5a00]">
                          Extra night{time(run.to) - time(run.from) > DAY ? "s" : ""} · {next(run.from) === run.to ? short(run.from) : span(run.from, run.to)} {next(run.from) === run.to ? "is" : "are"} outside the booking
                        </p>
                      ))}
                      {removed.map((change, i) => (
                        <p key={`removed-${i}`} className="text-[#a3243f]">
                          Taken out: {change.guests} · {change.dates}
                        </p>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="text-ink-500 border-ink-100 mt-2 flex flex-wrap gap-x-4 gap-y-1 border-t pt-2 text-[11px]">
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded-sm ring-2 ring-[#1f9a5c] ring-inset" /> New since the last version
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded-sm ring-2 ring-[#e08a1e] ring-inset" /> Changed
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded-sm bg-[#fbe9d4]" /> Name to be confirmed
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded-sm" style={{ background: "repeating-linear-gradient(135deg, #f3f3f3 0 2px, #d6d6d6 2px 4px)" }} /> Outside the booking
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-1.5 w-3 bg-[#e8952a]" /> Extra nights asked
              </span>
              {changedOnly && rooms.length > shown.length && <span>{rooms.length - shown.length} unchanged rooms hidden</span>}
            </div>
          </section>
        );
      })}
    </div>
  );
}
