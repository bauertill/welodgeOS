"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { FormError, friendlyError } from "~/app/_components/form";
import { addDays, dayKey, parseDay } from "~/lib/dates";
import { formatDate } from "~/lib/format";
import { todayAt } from "~/lib/guest-room";
import { api, type RouterOutputs } from "~/trpc/react";

type Departure = RouterOutputs["inspection"]["departures"][number];

/**
 * Check-out, per property, on a phone (doc §6.12, the owner 2026-11-30): the day's departures; each
 * room inspected as the guests leave — compared with the room as they found it — the key back, and
 * checked out; then the check-out report with what changed.
 */
export function CheckOutView({ eventId, timeZone }: { eventId: string; timeZone: string | null }) {
  const today = todayAt(timeZone);
  const [day, setDay] = useState(today);
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const departures = api.inspection.departures.useQuery({ eventId, day });
  const list = useMemo(() => departures.data ?? [], [departures.data]);
  const properties = useMemo(() => {
    const map = new Map<string, { id: string; name: string; rooms: number; done: number }>();
    for (const stay of list) {
      const one = map.get(stay.propertyId) ?? { id: stay.propertyId, name: stay.property, rooms: 0, done: 0 };
      one.rooms += 1;
      if (stay.inspection?.status === "DONE") one.done += 1;
      map.set(stay.propertyId, one);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [list]);
  useEffect(() => {
    if (propertyId && !properties.some((one) => one.id === propertyId)) setPropertyId(null);
    if (!propertyId && properties.length === 1) setPropertyId(properties[0]!.id);
  }, [properties, propertyId]);
  const move = (by: number) => setDay(dayKey(addDays(parseDay(day), by)));
  const chosen = properties.find((one) => one.id === propertyId) ?? null;
  const rooms = chosen ? list.filter((stay) => stay.propertyId === chosen.id) : [];

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={() => move(-1)} className="border-ink-200 text-ink-700 hover:bg-ink-50 rounded-full border bg-white px-3 py-1.5 text-[14px]" aria-label="Day before">
          ←
        </button>
        <label className="relative text-center">
          <span className="text-ink-900 text-[16px] font-semibold">Leaving {day === today ? `today, ${formatDate(parseDay(day))}` : formatDate(parseDay(day))}</span>
          <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Pick a day" />
        </label>
        <button type="button" onClick={() => move(1)} className="border-ink-200 text-ink-700 hover:bg-ink-50 rounded-full border bg-white px-3 py-1.5 text-[14px]" aria-label="Day after">
          →
        </button>
      </div>

      {departures.isLoading ? (
        <p className="text-ink-500 text-sm font-light">Loading the departures…</p>
      ) : !properties.length ? (
        <p className="text-ink-500 rounded-2xl bg-white p-6 text-center text-[14px] font-light">Nobody leaves this day.</p>
      ) : !chosen ? (
        <div className="space-y-2">
          <p className="text-ink-500 text-[13px] font-light">Where are you checking guests out?</p>
          {properties.map((one) => (
            <button key={one.id} type="button" onClick={() => setPropertyId(one.id)} className="hover:border-brand-300 border-ink-200/60 flex w-full items-center justify-between gap-3 rounded-2xl border bg-white px-4 py-3.5 text-left">
              <span>
                <span className="text-ink-900 block text-[15px] font-semibold">{one.name}</span>
                <span className="text-ink-500 text-[13px] font-light">
                  {one.rooms} {one.rooms === 1 ? "room" : "rooms"} leaving
                </span>
              </span>
              <span className={`shrink-0 text-[13px] font-medium ${one.done === one.rooms ? "text-[#0a7a47]" : "text-ink-600"}`}>
                {one.done}/{one.rooms} inspected →
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="rounded-2xl bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
            {properties.length > 1 && (
              <button type="button" onClick={() => setPropertyId(null)} className="text-ink-500 mb-1 text-[12px] hover:underline">
                ← Every property
              </button>
            )}
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-ink-900 text-[18px] font-bold">{chosen.name}</h2>
              <span className={`text-[14px] font-semibold ${chosen.done === chosen.rooms ? "text-[#0a7a47]" : "text-ink-700"}`}>
                {chosen.done} of {chosen.rooms} inspected
              </span>
            </div>
            <div className="bg-ink-100 mt-2 h-1.5 overflow-hidden rounded-full">
              <div className="h-full rounded-full bg-[#0a7a47] transition-all" style={{ width: `${chosen.rooms ? (chosen.done / chosen.rooms) * 100 : 0}%` }} />
            </div>
            <p className="text-ink-500 mt-2 text-[12px] font-light">
              {rooms.reduce((n, stay) => n + (stay.differences ?? 0), 0)} differences found so far · {rooms.filter((stay) => stay.keyHandedOver && !stay.keyReturned).length} keys still out
            </p>
          </div>
          <ul className="overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
            {rooms.map((stay) => (
              <DepartureRow key={stay.id} stay={stay} eventId={eventId} day={day} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function DepartureRow({ stay, eventId, day }: { stay: Departure; eventId: string; day: string }) {
  const router = useRouter();
  const utils = api.useUtils();
  const refresh = () => void utils.inspection.departures.invalidate({ eventId, day });
  const start = api.inspection.checkout.useMutation({ onSuccess: (result) => router.push(`/inspections/${result.id}`) });
  const setOut = api.inspection.setCheckedOut.useMutation({ onSuccess: refresh });
  const setKey = api.inspection.setKeyReturned.useMutation({ onSuccess: refresh });
  const error = start.error ?? setOut.error ?? setKey.error;
  const inspection = stay.inspection;
  return (
    <li className={`border-ink-100 border-b px-4 py-3 last:border-b-0 ${inspection?.status === "DONE" ? "bg-[#f3fbe6]" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-ink-900 text-[16px] font-bold">
            {stay.unit} <span className="text-ink-500 text-[12px] font-light">· {stay.roomType}</span>
          </p>
          <p className="text-ink-500 text-[12px] font-light">
            {stay.client} · stayed from {formatDate(stay.checkIn)}
          </p>
          <p className="text-ink-700 mt-0.5 text-[13px]">{stay.guests.join(", ") || "No names"}</p>
        </div>
        {inspection?.status === "DONE" ? (
          <Link href={`/inspections/${inspection.id}/checkout`} className={`shrink-0 rounded-full px-3 py-1.5 text-[12px] font-bold ${stay.differences ? "bg-[#fbd5dc] text-[#8f1d35]" : "bg-[#d9f99d] text-[#2f4a00]"}`}>
            {stay.differences ? `${stay.differences} difference${stay.differences === 1 ? "" : "s"} →` : "✓ No differences →"}
          </Link>
        ) : inspection?.status === "IN_PROGRESS" ? (
          <Link href={`/inspections/${inspection.id}`} className="bg-brand-500 shrink-0 rounded-full px-3 py-1.5 text-[12px] font-semibold text-white">
            Carry on →
          </Link>
        ) : (
          <button type="button" disabled={start.isPending} onClick={() => start.mutate({ stayId: stay.id })} className="bg-brand-500 shrink-0 rounded-full px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-60">
            {start.isPending ? "Starting…" : "Inspect →"}
          </button>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        {stay.keyHandedOver ? (
          <label className="text-ink-700 flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={stay.keyReturned} onChange={(e) => setKey.mutate({ stayId: stay.id, on: e.target.checked })} className="accent-brand-500 h-4 w-4" />
            Key returned
          </label>
        ) : (
          <span className="text-ink-400 text-[12px]">No physical key</span>
        )}
        {stay.checkedOutAt ? (
          <button type="button" onClick={() => setOut.mutate({ stayId: stay.id, on: false })} className="text-[12px] font-semibold text-[#0a7a47]" title="Undo">
            ✓ Checked out
          </button>
        ) : (
          <button type="button" onClick={() => setOut.mutate({ stayId: stay.id, on: true })} className="border-ink-200 text-ink-700 rounded-full border px-3 py-1 text-[12px]">
            Checked out
          </button>
        )}
      </div>
      <FormError message={error ? friendlyError(error) : null} />
    </li>
  );
}
