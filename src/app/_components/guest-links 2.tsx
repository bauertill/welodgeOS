"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { Button, Field, FormError, friendlyError, Input, Textarea } from "~/app/_components/form";
import { Popup } from "~/app/_components/popup";
import { formatDate, formatRange } from "~/lib/format";
import { api, type RouterOutputs } from "~/trpc/react";

type Data = RouterOutputs["guestRoom"]["guests"];
type Room = Data["rooms"][number];
type Stay = Room["stays"][number];

const reportWords: Record<Stay["report"]["state"], [string, string]> = {
  "before-arrival": ["Report: on arrival", "bg-ink-50 text-ink-500 ring-1 ring-ink-200"],
  waiting: ["Report: opens on their first visit", "bg-[#fde3c4] text-[#8a4b00]"],
  open: ["Report: 24 hours running", "bg-[#e6f0fb] text-[#1d5fa8]"],
  confirmed: ["Report: confirmed by guests", "bg-[#d9f99d] text-[#2f4a00]"],
  final: ["Report: final", "bg-ink-100 text-ink-700"],
};

/**
 * The guests' room pages for an event (doc §6.11), on the Operations tab: the emergency numbers and
 * contact every page shows; per property and room, the room's own details (codes, Wi-Fi) and each
 * stay's link — copied, opened, emailed to the guests, printed as a QR card — and where its check-in
 * report stands.
 */
export function GuestsView({ eventId }: { eventId: string }) {
  const data = api.guestRoom.guests.useQuery({ eventId });
  const utils = api.useUtils();
  const refresh = () => void utils.guestRoom.guests.invalidate({ eventId });
  const router = useRouter();
  const makeLinks = api.guestRoom.makeLinks.useMutation({ onSuccess: refresh });
  const sendLinks = api.guestRoom.sendLinks.useMutation({ onSuccess: refresh });
  const [editing, setEditing] = useState<Room | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const groups = useMemo(() => {
    const map = new Map<string, { id: string; name: string; rooms: Room[] }>();
    for (const room of data.data?.rooms ?? []) {
      const group = map.get(room.propertyId) ?? { id: room.propertyId, name: room.property, rooms: [] };
      group.rooms.push(room);
      map.set(room.propertyId, group);
    }
    return [...map.values()];
  }, [data.data]);
  if (data.isLoading) return <p className="text-ink-500 text-sm font-light">Loading the guests…</p>;
  if (!data.data) return null;
  const link = (token: string) => `${window.location.origin}/room/${token}`;
  const email = async (stays: Stay[]) => {
    setResult(null);
    const done = await sendLinks.mutateAsync({ stayIds: stays.map((stay) => stay.id) });
    setResult(`${done.sent} email${done.sent === 1 ? "" : "s"} sent.${done.nobody.length ? ` No guest email on the rooming list for ${done.nobody.length === 1 ? done.nobody[0] : `${done.nobody.length} rooms`}.` : ""}`);
  };
  const printCards = async (group: { id: string; rooms: Room[] }) => {
    const missing = group.rooms.flatMap((room) => room.stays).filter((stay) => !stay.token);
    if (missing.length) await makeLinks.mutateAsync({ stayIds: missing.map((stay) => stay.id) });
    router.push(`/events/${eventId}/operations/guests/cards/${group.id}`);
  };

  return (
    <div className="space-y-4">
      <EventGuestInfo eventId={eventId} emergencyNumbers={data.data.event.emergencyNumbers} guestContact={data.data.event.guestContact} timeZone={data.data.event.timeZone} onSaved={refresh} />
      {result && <p className="rounded-xl bg-[#e8f6ee] px-4 py-2.5 text-[13px] text-[#0a5a35]">{result}</p>}
      <FormError message={sendLinks.error ? friendlyError(sendLinks.error) : makeLinks.error ? friendlyError(makeLinks.error) : null} />
      {groups.length === 0 && (
        <div className="border-ink-200/60 rounded-xl border bg-white p-6 text-[13px] font-light">
          <p className="text-ink-900 font-medium">No guests yet</p>
          <p className="text-ink-500 mt-1">A room shows here once its guests are on a client&rsquo;s rooming list — each stay gets its own page.</p>
        </div>
      )}
      {groups.map((group) => {
        const stays = group.rooms.flatMap((room) => room.stays);
        const withEmail = stays.filter((stay) => stay.emails.length);
        const noDetails = group.rooms.filter((room) => !room.info?.roomCode && !room.info?.wifiName).length;
        return (
          <div key={group.id} className="border-ink-200/60 overflow-hidden rounded-xl border bg-white">
            <div className="border-ink-200/60 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div>
                <p className="text-ink-900 font-semibold">{group.name}</p>
                <p className="text-ink-500 text-[12px] font-light">
                  {group.rooms.length} {group.rooms.length === 1 ? "room" : "rooms"} · {stays.length} {stays.length === 1 ? "stay" : "stays"} · {stays.filter((stay) => stay.sentAt).length} emailed
                  {noDetails ? <span className="text-[#8a4b00]"> · {noDetails} without codes or Wi-Fi</span> : null}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" className="px-3 py-1 text-[12px]" disabled={makeLinks.isPending} onClick={() => void printCards(group)}>
                  Print QR cards
                </Button>
                <Button
                  type="button"
                  className="px-3 py-1 text-[12px]"
                  disabled={!withEmail.length || sendLinks.isPending}
                  onClick={() => window.confirm(`Email their room's link to the guests of ${withEmail.length} ${withEmail.length === 1 ? "stay" : "stays"} at ${group.name}?`) && void email(withEmail)}
                >
                  {sendLinks.isPending ? "Sending…" : `Email the links (${withEmail.length})`}
                </Button>
              </div>
            </div>
            <ul className="divide-ink-200/40 divide-y">
              {group.rooms.map((room) => (
                <li key={room.slotId} className="grid gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[180px_1fr]">
                  <div>
                    <p className="text-ink-900 text-[14px] font-semibold">{room.unit}</p>
                    <p className="text-ink-500 text-[12px] font-light">{room.roomType}</p>
                    <button type="button" onClick={() => setEditing(room)} className="text-brand-700 mt-1 text-[12px] hover:underline">
                      {room.info?.roomCode || room.info?.wifiName ? "Codes and Wi-Fi ✓" : "+ Codes and Wi-Fi"}
                    </button>
                  </div>
                  <ul className="space-y-2">
                    {room.stays.map((stay) => {
                      const [words, style] = reportWords[stay.report.state];
                      return (
                        <li key={stay.id} className="flex flex-col gap-1.5 md:flex-row md:items-center md:justify-between">
                          <div className="min-w-0">
                            <p className="text-ink-900 text-[13px]">
                              <span className="font-medium">{formatRange(stay.checkIn, stay.checkOut)}</span>
                              <span className="text-ink-500 font-light"> · {stay.guests.join(", ") || "No names yet"} · {stay.client}</span>
                            </p>
                            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className={`rounded-full px-2 py-0.5 font-semibold ${style}`}>{words}</span>
                              {stay.checkedInAt && <span className="rounded-full bg-[#d9f99d] px-2 py-0.5 font-semibold text-[#2f4a00]">Checked in</span>}
                              <span className={`rounded-full px-2 py-0.5 font-semibold ${stay.passports >= Math.max(1, stay.guests.length) ? "bg-[#d9f99d] text-[#2f4a00]" : "bg-ink-50 text-ink-500 ring-ink-200 ring-1"}`}>
                                Passports {stay.passports}/{Math.max(1, stay.guests.length)}
                              </span>
                              {stay.reported > 0 && (
                                <Link href={`/events/${eventId}/operations/defects`} className="rounded-full bg-[#fbd5dc] px-2 py-0.5 font-semibold text-[#8f1d35] hover:underline">
                                  {stay.reported} reported by the guests
                                </Link>
                              )}
                              <span className="text-ink-500 font-light">
                                {stay.sentAt ? `emailed ${formatDate(stay.sentAt)}` : stay.emails.length ? `${stay.emails.length} email${stay.emails.length === 1 ? "" : "s"} on the list` : "no email on the rooming list"}
                                {stay.guestEmail ? ` · gave ${stay.guestEmail}` : ""}
                              </span>
                            </p>
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center gap-3 text-[12px]">
                            {stay.token ? (
                              <>
                                <button type="button" className="text-brand-700 hover:underline" onClick={() => void navigator.clipboard.writeText(link(stay.token!)).then(() => setCopied(stay.id))}>
                                  {copied === stay.id ? "Copied" : "Copy link"}
                                </button>
                                <a href={`/room/${stay.token}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                                  Open ↗
                                </a>
                                {stay.emails.length > 0 && (
                                  <button type="button" className="text-brand-700 hover:underline" disabled={sendLinks.isPending} onClick={() => void email([stay])}>
                                    {stay.sentAt ? "Email again" : "Email"}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="text-ink-500 hover:underline"
                                  onClick={() => window.confirm("Make a new link? The old one — and any QR card printed with it — stops working.") && makeLinks.mutate({ stayIds: [stay.id], fresh: true })}
                                >
                                  New link
                                </button>
                              </>
                            ) : (
                              <button type="button" className="text-brand-700 font-medium hover:underline" onClick={() => makeLinks.mutate({ stayIds: [stay.id] })}>
                                Make the link
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {editing && (
        <RoomInfoPopup
          eventId={eventId}
          room={editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

/** What every guest page of the event shows: the local emergency numbers, and our person on the ground. */
function EventGuestInfo({ eventId, emergencyNumbers, guestContact, timeZone, onSaved }: { eventId: string; emergencyNumbers: string | null; guestContact: string | null; timeZone: string | null; onSaved: () => void }) {
  const [numbers, setNumbers] = useState(emergencyNumbers ?? "");
  const [contact, setContact] = useState(guestContact ?? "");
  const [zone, setZone] = useState(timeZone ?? "");
  const zones = useMemo(() => (typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []), []);
  const save = api.guestRoom.saveEventGuestInfo.useMutation({ onSuccess: onSaved });
  const changed = numbers !== (emergencyNumbers ?? "") || contact !== (guestContact ?? "") || zone !== (timeZone ?? "");
  return (
    <div className="border-ink-200/60 rounded-xl border bg-white p-4">
      <p className="text-ink-900 font-semibold">On every guest&rsquo;s page</p>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <Field label="Emergency numbers">
          <Textarea rows={2} value={numbers} onChange={(e) => setNumbers(e.target.value)} placeholder="Fire, ambulance, police: 911" />
        </Field>
        <Field label="We Lodge on the ground — who guests call">
          <Textarea rows={2} value={contact} onChange={(e) => setContact(e.target.value)} placeholder="e.g. Ami, +1 213 555 0100 (WhatsApp), 8:00–22:00" />
        </Field>
        <Field label="Time zone" hint="Codes show from the morning of arrival, there.">
          <Input value={zone} onChange={(e) => setZone(e.target.value)} list="event-time-zones" placeholder="America/Los_Angeles" />
          <datalist id="event-time-zones">
            {zones.map((one) => (
              <option key={one} value={one} />
            ))}
          </datalist>
        </Field>
      </div>
      <FormError message={save.error ? friendlyError(save.error) : null} />
      {changed && (
        <div className="mt-2 flex justify-end">
          <Button type="button" className="px-3 py-1 text-[12px]" disabled={save.isPending} onClick={() => save.mutate({ eventId, emergencyNumbers: numbers, guestContact: contact, timeZone: zone })}>
            Save
          </Button>
        </div>
      )}
    </div>
  );
}

function RoomInfoPopup({ eventId, room, onClose, onDone }: { eventId: string; room: Room; onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState({
    entranceCode: room.info?.entranceCode ?? "",
    roomCode: room.info?.roomCode ?? "",
    wifiName: room.info?.wifiName ?? "",
    wifiPassword: room.info?.wifiPassword ?? "",
    notes: room.info?.notes ?? "",
  });
  const save = api.guestRoom.saveRoomInfo.useMutation({ onSuccess: onDone });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  return (
    <Popup size="medium" title={`${room.property} · ${room.unit}`} subtitle="Shown to this room's guests on their page, only while their stay is on." onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ eventId, slotId: room.slotId, ...form });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Main entrance code">
            <Input value={form.entranceCode} onChange={set("entranceCode")} placeholder="e.g. 0829#" />
          </Field>
          <Field label="Door code or key">
            <Input value={form.roomCode} onChange={set("roomCode")} placeholder="e.g. 5834*" />
          </Field>
          <Field label="Wi-Fi network">
            <Input value={form.wifiName} onChange={set("wifiName")} />
          </Field>
          <Field label="Wi-Fi password">
            <Input value={form.wifiPassword} onChange={set("wifiPassword")} />
          </Field>
        </div>
        <Field label="Anything else about this room">
          <Textarea rows={3} value={form.notes} onChange={set("notes")} placeholder="e.g. Rubbish: the bins behind the building, Mondays and Thursdays. Parking space 14." />
        </Field>
        <FormError message={save.error ? friendlyError(save.error) : null} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Popup>
  );
}
