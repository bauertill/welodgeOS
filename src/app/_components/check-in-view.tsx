"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { FormError, friendlyError } from "~/app/_components/form";
import { addDays, dayKey, parseDay } from "~/lib/dates";
import { formatDate } from "~/lib/format";
import { todayAt } from "~/lib/guest-room";
import { api, type RouterOutputs } from "~/trpc/react";

type Stay = RouterOutputs["guestRoom"]["checkIns"][number];

/**
 * Check-in on site, on a phone (doc §6.11, the owner 2026-11-29): done **per property** — whoever is in
 * the lobby picks the property, and has the day's arrivals there as one list: each room, its guests and
 * their emails (typed at the desk when the client did not give them), the passports, the check-in sent,
 * the key, and checked in.
 */
export function CheckInView({ eventId, timeZone }: { eventId: string; timeZone: string | null }) {
  const today = todayAt(timeZone);
  // A day from the calendar's "Check-in this day", else today.
  const asked = useSearchParams().get("day");
  const [day, setDay] = useState(asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : today);
  // The days guests arrive, to jump to (Ami, 2026-12-11: "I didn't want to click a thousand times to
  // see the actual check-in day in June 2027").
  const overview = api.inspection.overview.useQuery({ eventId });
  const arrivalDays = useMemo(() => [...new Set((overview.data?.apartments ?? []).flatMap((room) => room.arrivals))].sort(), [overview.data]);
  const upcoming = arrivalDays.filter((one) => one >= today);
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const stays = api.guestRoom.checkIns.useQuery({ eventId, day });
  const list = useMemo(() => stays.data ?? [], [stays.data]);
  const properties = useMemo(() => {
    const map = new Map<string, { id: string; name: string; rooms: number; guests: number; done: number }>();
    for (const stay of list) {
      const one = map.get(stay.propertyId) ?? { id: stay.propertyId, name: stay.property, rooms: 0, guests: 0, done: 0 };
      one.rooms += 1;
      one.guests += stay.guests.length;
      if (stay.checkedInAt) one.done += 1;
      map.set(stay.propertyId, one);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [list]);
  // One property arriving that day: straight into it.
  useEffect(() => {
    if (propertyId && !properties.some((one) => one.id === propertyId)) setPropertyId(null);
    if (!propertyId && properties.length === 1) setPropertyId(properties[0]!.id);
  }, [properties, propertyId]);
  const move = (by: number) => setDay(dayKey(addDays(parseDay(day), by)));
  const chosen = properties.find((one) => one.id === propertyId) ?? null;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {/* The day */}
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={() => move(-1)} className="border-ink-200 text-ink-700 hover:bg-ink-50 rounded-full border bg-white px-3 py-1.5 text-[14px]" aria-label="Day before">
          ←
        </button>
        <label className="relative text-center">
          <span className="text-ink-900 text-[16px] font-semibold">{day === today ? `Today, ${formatDate(parseDay(day))}` : formatDate(parseDay(day))}</span>
          <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Pick a day" />
        </label>
        <button type="button" onClick={() => move(1)} className="border-ink-200 text-ink-700 hover:bg-ink-50 rounded-full border bg-white px-3 py-1.5 text-[14px]" aria-label="Day after">
          →
        </button>
      </div>

      {upcoming.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-[12px]">
          <span className="text-ink-500 shrink-0 font-light">Arrival days</span>
          {upcoming.slice(0, 20).map((one) => (
            <button
              key={one}
              type="button"
              onClick={() => setDay(one)}
              className={`shrink-0 rounded-full border px-2.5 py-1 ${one === day ? "border-brand-500 bg-brand-50 text-brand-800 font-medium" : "border-ink-200 text-ink-700 hover:border-brand-300 bg-white"}`}
            >
              {formatDate(parseDay(one))}
            </button>
          ))}
        </div>
      )}

      {stays.isLoading ? (
        <p className="text-ink-500 text-sm font-light">Loading the arrivals…</p>
      ) : !properties.length ? (
        <div className="text-ink-500 rounded-2xl bg-white p-6 text-center text-[14px] font-light">
          <p>Nobody arrives this day.</p>
          {(upcoming.find((one) => one > day) ?? null) && (
            <button type="button" onClick={() => setDay(upcoming.find((one) => one > day)!)} className="text-brand-700 mt-2 text-[13px] font-medium hover:underline">
              Next arrivals: {formatDate(parseDay(upcoming.find((one) => one > day)!))} →
            </button>
          )}
        </div>
      ) : !chosen ? (
        <div className="space-y-2">
          <p className="text-ink-500 text-[13px] font-light">Where are you checking guests in?</p>
          {properties.map((one) => (
            <button
              key={one.id}
              type="button"
              onClick={() => setPropertyId(one.id)}
              className="hover:border-brand-300 border-ink-200/60 flex w-full items-center justify-between gap-3 rounded-2xl border bg-white px-4 py-3.5 text-left"
            >
              <span>
                <span className="text-ink-900 block text-[15px] font-semibold">{one.name}</span>
                <span className="text-ink-500 text-[13px] font-light">
                  {one.rooms} {one.rooms === 1 ? "room" : "rooms"} · {one.guests} {one.guests === 1 ? "guest" : "guests"}
                </span>
              </span>
              <span className={`shrink-0 text-[13px] font-medium ${one.done === one.rooms ? "text-[#0a7a47]" : "text-ink-600"}`}>
                {one.done}/{one.rooms} in →
              </span>
            </button>
          ))}
        </div>
      ) : (
        <PropertyCheckIn eventId={eventId} day={day} property={chosen} stays={list.filter((stay) => stay.propertyId === chosen.id)} onBack={properties.length > 1 ? () => setPropertyId(null) : null} />
      )}
    </div>
  );
}

function PropertyCheckIn({ eventId, day, property, stays, onBack }: { eventId: string; day: string; property: { name: string; rooms: number; done: number }; stays: Stay[]; onBack: (() => void) | null }) {
  const utils = api.useUtils();
  const refresh = () => void utils.guestRoom.checkIns.invalidate({ eventId, day });
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const sendAll = api.guestRoom.sendLinks.useMutation({ onSuccess: refresh });
  const words = search.trim().toLowerCase();
  const shown = stays.filter((stay) => !words || `${stay.unit} ${stay.client} ${stay.guests.map((guest) => `${guest.name} ${guest.email}`).join(" ")}`.toLowerCase().includes(words));
  const ready = stays.filter((stay) => !stay.sentAt && stay.guests.some((guest) => guest.email));
  const missing = stays.reduce((n, stay) => n + stay.guests.filter((guest) => !guest.email).length, 0);
  const passports = stays.reduce((n, stay) => n + stay.passports.length, 0);
  const guests = stays.reduce((n, stay) => n + stay.guests.length, 0);

  return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
        {onBack && (
          <button type="button" onClick={onBack} className="text-ink-500 mb-1 text-[12px] hover:underline">
            ← Every property
          </button>
        )}
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-ink-900 text-[18px] font-bold">{property.name}</h2>
          <span className={`text-[14px] font-semibold ${property.done === property.rooms ? "text-[#0a7a47]" : "text-ink-700"}`}>
            {property.done} of {property.rooms} {property.rooms === 1 ? "room" : "rooms"} checked in
          </span>
        </div>
        <div className="bg-ink-100 mt-2 h-1.5 overflow-hidden rounded-full">
          <div className="h-full rounded-full bg-[#0a7a47] transition-all" style={{ width: `${property.rooms ? (property.done / property.rooms) * 100 : 0}%` }} />
        </div>
        <p className="text-ink-500 mt-2 text-[12px] font-light">
          {guests} {guests === 1 ? "guest" : "guests"} · {passports} passport{passports === 1 ? "" : "s"} received
          {missing ? <span className="font-medium text-[#c03654]"> · {missing} without an email — ask them</span> : null}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a guest or room…" className="border-ink-200 focus:border-brand-400 min-w-0 flex-1 rounded-xl border px-3 py-2 text-[14px] outline-none" />
          {ready.length > 0 && (
            <button
              type="button"
              disabled={sendAll.isPending}
              onClick={() => sendAll.mutate({ stayIds: ready.map((stay) => stay.id) }, { onSuccess: (result) => setNotice(`Check-in sent — ${result.sent} email${result.sent === 1 ? "" : "s"}.`) })}
              className="bg-brand-500 shrink-0 rounded-xl px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-60"
            >
              {sendAll.isPending ? "Sending…" : `Send to all not sent yet (${ready.length})`}
            </button>
          )}
        </div>
        {notice && <p className="mt-2 text-[13px] font-medium text-[#0a7a47]">{notice}</p>}
        <FormError message={sendAll.error ? friendlyError(sendAll.error) : null} />
      </div>

      <ul className="divide-ink-100 overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
        {shown.map((stay) => (
          <RoomRow key={stay.id} stay={stay} onChange={refresh} />
        ))}
        {!shown.length && <li className="text-ink-500 px-4 py-6 text-center text-[13px] font-light">Nobody matches &ldquo;{search}&rdquo;.</li>}
      </ul>
    </div>
  );
}

/** One room in the lobby list: its guests and their emails, sent, passports, key, checked in. */
function RoomRow({ stay, onChange }: { stay: Stay; onChange: () => void }) {
  const [emails, setEmails] = useState<Record<number, string>>(() => Object.fromEntries(stay.guests.map((guest) => [guest.index, guest.email])));
  const saveEmails = api.guestRoom.saveGuestEmails.useMutation({ onSuccess: onChange });
  const send = api.guestRoom.sendCheckIn.useMutation({ onSuccess: onChange });
  const setKey = api.guestRoom.setKey.useMutation({ onSuccess: onChange });
  const setCheckedIn = api.guestRoom.setCheckedIn.useMutation({ onSuccess: onChange });
  const passports = new Set(stay.passports.map((one) => one.guest));
  const error = saveEmails.error ?? send.error ?? setKey.error ?? setCheckedIn.error;
  const anyEmail = stay.guests.some((guest) => (emails[guest.index] ?? "").trim());
  // An email typed is kept as soon as the box is left.
  const keep = (index: number) => {
    const value = (emails[index] ?? "").trim();
    if (value === (stay.guests.find((guest) => guest.index === index)?.email ?? "")) return;
    saveEmails.mutate({ stayId: stay.id, emails: [{ index, email: value }] });
  };
  return (
    <li className={`border-ink-100 border-b px-4 py-3 last:border-b-0 ${stay.checkedInAt ? "bg-[#f3fbe6]" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-ink-900 text-[16px] font-bold">
            {stay.unit} <span className="text-ink-500 text-[12px] font-light">· {stay.roomType}</span>
          </p>
          <p className="text-ink-500 text-[12px] font-light">
            {stay.client} · until {formatDate(stay.checkOut)}
            {stay.arrival ? ` · ${stay.arrival}` : ""}
          </p>
        </div>
        {stay.checkedInAt ? (
          <button type="button" onClick={() => setCheckedIn.mutate({ stayId: stay.id, on: false })} className="shrink-0 rounded-full bg-[#d9f99d] px-3 py-1.5 text-[12px] font-bold text-[#2f4a00]" title="Undo">
            ✓ Checked in
          </button>
        ) : (
          <button type="button" disabled={setCheckedIn.isPending} onClick={() => setCheckedIn.mutate({ stayId: stay.id, on: true })} className="shrink-0 rounded-full bg-[#0a7a47] px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-60">
            Check in
          </button>
        )}
      </div>

      <ul className="mt-2 space-y-1.5">
        {stay.guests.map((guest) => (
          <li key={guest.index} className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 sm:grid-cols-[160px_1fr_auto]">
            <span className="text-ink-900 truncate text-[14px]">{guest.name}</span>
            <span className={`text-[11px] font-semibold sm:order-last ${passports.has(guest.name) ? "text-[#0a7a47]" : "text-ink-400"}`}>{passports.has(guest.name) ? "✓ Passport" : "No passport"}</span>
            <input
              type="email"
              inputMode="email"
              autoComplete="off"
              value={emails[guest.index] ?? ""}
              onChange={(e) => setEmails({ ...emails, [guest.index]: e.target.value })}
              onBlur={() => keep(guest.index)}
              placeholder="Email — ask them"
              className={`col-span-2 min-w-0 rounded-lg border px-2.5 py-1.5 text-[14px] outline-none sm:col-span-1 ${emails[guest.index] ? "border-ink-200" : "border-[#c03654]/40 bg-[#fbd5dc]/20"} focus:border-brand-400`}
            />
          </li>
        ))}
      </ul>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <label className="text-ink-700 flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={stay.keyHandedOver} onChange={(e) => setKey.mutate({ stayId: stay.id, on: e.target.checked })} className="accent-brand-500 h-4 w-4" />
          Key handed over
        </label>
        <span className="flex items-center gap-2">
          {stay.sentAt && <span className="text-[12px] text-[#0a7a47]">✓ Sent {formatDate(stay.sentAt)}</span>}
          <button
            type="button"
            disabled={!anyEmail || send.isPending || saveEmails.isPending}
            onClick={async () => {
              const changed = stay.guests.filter((guest) => (emails[guest.index] ?? "").trim() !== guest.email);
              if (changed.length) await saveEmails.mutateAsync({ stayId: stay.id, emails: changed.map((guest) => ({ index: guest.index, email: (emails[guest.index] ?? "").trim() })) });
              send.mutate({ stayId: stay.id });
            }}
            className={`rounded-lg px-3 py-1.5 text-[12px] font-semibold disabled:opacity-40 ${stay.sentAt ? "border-brand-300 text-brand-700 border" : "bg-brand-500 text-white"}`}
          >
            {send.isPending ? "Sending…" : stay.sentAt ? "Send again" : "Send check-in"}
          </button>
        </span>
      </div>
      {stay.passports.length > 0 && (
        <p className="mt-1.5 flex flex-wrap gap-x-3 text-[12px]">
          {stay.passports.map((one) => (
            <a key={one.url} href={one.url} target="_blank" rel="noreferrer" className="text-brand-700 underline">
              Passport · {one.guest}
            </a>
          ))}
        </p>
      )}
      <FormError message={error ? friendlyError(error) : null} />
    </li>
  );
}
