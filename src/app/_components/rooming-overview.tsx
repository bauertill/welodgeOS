"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { Input } from "~/app/_components/form";
import { parseDay } from "~/lib/dates";
import { formatDate } from "~/lib/format";
import { daysFrom, type RoomingUrgency } from "~/lib/rooming";
import { api, type RouterOutputs } from "~/trpc/react";

type Overview = RouterOutputs["rooming"]["overview"];
type Hotel = Overview["properties"][number];
type Client = Overview["clients"][number];

/**
 * The rooming lists at a glance, on Operations (doc §6.9, the owner 2026-11-30: "an oversight —
 * what's been sent, what hasn't, what's urgent"): every hotel's list — what it has from us — and
 * every client's — what we have from them — the most pressing first.
 */

const urgencyChip: Record<NonNullable<RoomingUrgency>, { label: string; style: string }> = {
  overdue: { label: "Overdue", style: "bg-[#c03654] text-white" },
  urgent: { label: "Urgent", style: "bg-[#fbd5dc] text-[#8f1d35]" },
  soon: { label: "Soon", style: "bg-[#fde3c4] text-[#8a4b00]" },
};

const hotelStatus: Record<Hotel["status"], { label: (hotel: Hotel) => string; style: string }> = {
  "no-names": { label: () => "Waiting for names", style: "bg-ink-100 text-ink-600" },
  "not-sent": { label: () => "Not sent yet", style: "bg-[#fbd5dc] text-[#8f1d35]" },
  changes: {
    label: (hotel) => {
      const n = hotel.since.new + hotel.since.changed + hotel.since.removed;
      return `${n} change${n === 1 ? "" : "s"} not sent`;
    },
    style: "bg-[#fde3c4] text-[#8a4b00]",
  },
  sent: { label: (hotel) => `✓ V${hotel.version} up to date`, style: "bg-[#d9f99d] text-[#2f4a00]" },
};

const clientStatus: Record<Client["status"], { label: (client: Client) => string; style: string }> = {
  "no-link": { label: () => "No link made", style: "bg-[#fbd5dc] text-[#8f1d35]" },
  waiting: { label: () => "Waiting for names", style: "bg-ink-100 text-ink-600" },
  partly: { label: (client) => `${Math.floor((client.named / client.nights) * 100)}% named`, style: "bg-[#fde3c4] text-[#8a4b00]" },
  "all-named": { label: () => "✓ All named", style: "bg-[#d9f99d] text-[#2f4a00]" },
};

type Filter = "all" | "todo" | "urgent";

const extraChip = "border border-[#e6c200] bg-[#ffe45c] text-[#5c4500]";

export function RoomingOverview({ eventId }: { eventId: string }) {
  const overview = api.rooming.overview.useQuery({ eventId });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("todo");
  const data = overview.data;
  const words = search.trim().toLowerCase();

  const hotels = useMemo(() => {
    const all = data?.properties ?? [];
    return all.filter(
      (hotel) => (!words || hotel.name.toLowerCase().includes(words)) && (filter === "all" || (filter === "urgent" ? hotel.urgency === "overdue" || hotel.urgency === "urgent" : hotel.status !== "sent" || hotel.named < hotel.nights || hotel.extraNights > 0)),
    );
  }, [data, words, filter]);
  const clients = useMemo(() => {
    const all = data?.clients ?? [];
    return all.filter(
      (client) =>
        (!words || client.client.toLowerCase().includes(words) || client.properties.some((name) => name.toLowerCase().includes(words))) &&
        (filter === "all" || (filter === "urgent" ? client.urgency === "overdue" || client.urgency === "urgent" : client.status !== "all-named" || client.pending > 0 || client.extraNights > 0)),
    );
  }, [data, words, filter]);

  const extensions = (data?.extensions ?? []).filter((one) => !words || [one.client, one.property, one.room, ...one.guests].some((text) => text.toLowerCase().includes(words)));
  const extraNights = (data?.extensions ?? []).reduce((sum, one) => sum + one.nights, 0);

  if (overview.isLoading) return <p className="text-ink-500 text-sm font-light">Loading the rooming lists…</p>;
  if (!data || (!data.properties.length && !data.clients.length))
    return (
      <div className="border-ink-200/60 rounded-xl border bg-white p-6 text-[13px] font-light">
        <p className="text-ink-900 font-medium">No rooming lists yet</p>
        <p className="text-ink-500 mt-1">A list starts once rooms are sold to a client at this event.</p>
      </div>
    );

  const count = <T,>(list: T[], test: (one: T) => boolean) => list.filter(test).length;
  const pressing = count(data.properties, (one) => one.urgency === "overdue" || one.urgency === "urgent") + count(data.clients, (one) => one.urgency === "overdue" || one.urgency === "urgent");

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Summary
          title="To the hotels"
          lines={[
            { n: count(data.properties, (one) => one.status === "not-sent"), text: "not sent yet", tone: "bad" },
            { n: count(data.properties, (one) => one.status === "changes"), text: "with changes not sent", tone: "warn" },
            { n: count(data.properties, (one) => one.status === "sent"), text: "up to date", tone: "good" },
          ]}
        />
        <Summary
          title="From the clients"
          lines={[
            { n: count(data.clients, (one) => one.status === "no-link" || one.status === "waiting"), text: "no names yet", tone: "bad" },
            { n: count(data.clients, (one) => one.status === "partly"), text: "partly named", tone: "warn" },
            { n: count(data.clients, (one) => one.pending > 0), text: "with changes not submitted", tone: "warn" },
            { n: count(data.clients, (one) => one.status === "all-named"), text: "all named", tone: "good" },
          ]}
        />
        <div className={`rounded-xl border px-4 py-3 ${pressing ? "border-[#f3b3c0] bg-[#fff5f7]" : "border-ink-200/60 bg-white"}`}>
          <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">Pressing</p>
          <p className={`mt-1 text-2xl font-semibold ${pressing ? "text-[#c03654]" : "text-[#0a7a47]"}`}>{pressing}</p>
          <p className="text-ink-500 text-[12px] font-light">overdue or urgent — a hotel&apos;s deadline within a week, or guests arriving within 2 weeks</p>
        </div>
        <a href="#extra-nights" className={`rounded-xl border px-4 py-3 ${extraNights ? "border-[#e6c200] bg-[#fff8d6]" : "border-ink-200/60 bg-white"}`}>
          <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">Extra nights asked</p>
          <p className={`mt-1 text-2xl font-semibold ${extraNights ? "text-[#8a5a00]" : "text-[#0a7a47]"}`}>{extraNights}</p>
          <p className="text-ink-500 text-[12px] font-light">
            {extraNights ? `night${extraNights === 1 ? "" : "s"} beyond the booking, in ${data.extensions.length} stay${data.extensions.length === 1 ? "" : "s"} — to get from the hotels` : "nothing asked beyond the bookings"}
          </p>
        </a>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Input className="w-64 py-1.5 text-[13px]" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search hotels or clients…" />
        <div className="border-ink-200 flex overflow-hidden rounded-full border bg-white text-[12px]">
          {(
            [
              ["todo", "Still to do"],
              ["urgent", "Pressing"],
              ["all", "All"],
            ] as const
          ).map(([key, label]) => (
            <button key={key} type="button" onClick={() => setFilter(key)} className={`px-3 py-1 ${filter === key ? "bg-ink-900 text-white" : "text-ink-700 hover:bg-ink-50"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {extensions.length > 0 && (
        <section id="extra-nights" className="space-y-2">
          <h2 className="text-ink-900 text-[15px] font-semibold">
            ⚠ Extra nights asked <span className="text-ink-500 text-[12px] font-light">— beyond what the client booked; acquisitions has a task to get them, and they clear once sold to the client</span>
          </h2>
          <div className="overflow-x-auto rounded-xl border border-[#e6c200] bg-[#fffbe6]">
            <table data-row-click className="w-full min-w-[820px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#f0d77a] text-[10px] tracking-wider text-[#5c4500] uppercase">
                  <th className="px-3 py-2 font-medium">Client</th>
                  <th className="px-3 py-2 font-medium">Property · room</th>
                  <th className="px-3 py-2 font-medium">Guests</th>
                  <th className="px-3 py-2 font-medium">Extra nights</th>
                  <th className="px-3 py-2 font-medium">Asked</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0d77a]">
                {extensions.map((one) => (
                  <tr key={one.stayId}>
                    <td className="px-3 py-2.5">
                      <Link href={`/sales/${one.salesRequestId}?from=rooming#rooming`} className="text-ink-900 font-medium hover:underline">
                        {one.client}
                      </Link>
                    </td>
                    <td className="text-ink-700 px-3 py-2.5">
                      <Link href={`/properties/${one.propertyId}?event=${eventId}&from=rooming#rooming`} className="hover:underline">
                        {one.property}
                      </Link>
                      <span className="text-ink-500 block text-[11px] font-light">{one.room}</span>
                    </td>
                    <td className="text-ink-700 px-3 py-2.5">{one.guests.join(", ") || <span className="text-ink-400">No names</span>}</td>
                    <td className="px-3 py-2.5 font-semibold text-[#5c4500]">
                      {one.nights} night{one.nights === 1 ? "" : "s"}
                      <span className="block text-[11px] font-normal">{one.runs.map((run) => `${formatDate(parseDay(run.checkIn))} – ${formatDate(parseDay(run.checkOut))}`).join(", ")}</span>
                    </td>
                    <td className="text-ink-700 px-3 py-2.5">{one.askedAt ? formatDate(one.askedAt) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-ink-900 text-[15px] font-semibold">
          To the hotels <span className="text-ink-500 text-[12px] font-light">— the master list per property, as sent to it</span>
        </h2>
        {hotels.length === 0 ? (
          <p className="text-ink-500 rounded-xl bg-white px-4 py-3 text-[13px] font-light">{filter === "all" ? "Nothing matches." : "Nothing to do here."}</p>
        ) : (
          <div className="border-ink-200/60 overflow-x-auto rounded-xl border bg-white">
            <table data-row-click className="w-full min-w-[820px] text-left text-[13px]">
              <thead>
                <tr className="text-ink-500 border-ink-200/60 border-b text-[10px] tracking-wider uppercase">
                  <th className="px-3 py-2 font-medium">Property</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Last sent</th>
                  <th className="px-3 py-2 font-medium">Names</th>
                  <th className="px-3 py-2 font-medium">Hotel&apos;s deadline</th>
                  <th className="px-3 py-2 font-medium">First arrival</th>
                </tr>
              </thead>
              <tbody className="divide-ink-200/40 divide-y">
                {hotels.map((hotel) => (
                  <tr key={hotel.id} className={hotel.urgency === "overdue" ? "bg-[#fff5f7]" : ""}>
                    <td className="px-3 py-2.5">
                      <Link href={`/properties/${hotel.id}?event=${eventId}&from=rooming#rooming`} className="text-ink-900 font-medium hover:underline">
                        {hotel.name}
                      </Link>
                      <span className="text-ink-500 block text-[11px] font-light">
                        {hotel.clients} {hotel.clients === 1 ? "client" : "clients"} · {hotel.rooms} {hotel.rooms === 1 ? "room" : "rooms"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <Chip style={hotelStatus[hotel.status].style}>{hotelStatus[hotel.status].label(hotel)}</Chip>
                        {hotel.urgency && <Chip style={urgencyChip[hotel.urgency].style}>{urgencyChip[hotel.urgency].label}</Chip>}
                        {hotel.extraNights > 0 && <Chip style={extraChip}>+{hotel.extraNights} extra night{hotel.extraNights === 1 ? "" : "s"} asked</Chip>}
                      </div>
                      {hotel.status === "changes" && (
                        <span className="text-ink-500 mt-0.5 block text-[11px] font-light">{[hotel.since.new && `${hotel.since.new} new`, hotel.since.changed && `${hotel.since.changed} changed`, hotel.since.removed && `${hotel.since.removed} taken out`].filter(Boolean).join(", ")}</span>
                      )}
                    </td>
                    <td className="text-ink-700 px-3 py-2.5">
                      {hotel.sentAt ? (
                        <>
                          V{hotel.version} · {formatDate(hotel.sentAt)}
                          <span className="text-ink-500 block text-[11px] font-light">{hotel.sentTo ? `emailed to ${hotel.sentTo}` : hotel.sentBy ? `marked sent by ${hotel.sentBy}` : "marked as sent"}</span>
                        </>
                      ) : (
                        <span className="text-ink-400">Never</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <Named named={hotel.named} nights={hotel.nights} />
                    </td>
                    <td className="px-3 py-2.5">
                      <When day={hotel.deadline} today={data.today} empty="Not set" />
                    </td>
                    <td className="px-3 py-2.5">
                      <When day={hotel.firstArrival} today={data.today} empty="—" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-ink-900 text-[15px] font-semibold">
          From the clients <span className="text-ink-500 text-[12px] font-light">— who sleeps where, from their link or typed in by us</span>
        </h2>
        {clients.length === 0 ? (
          <p className="text-ink-500 rounded-xl bg-white px-4 py-3 text-[13px] font-light">{filter === "all" ? "Nothing matches." : "Nothing to do here."}</p>
        ) : (
          <div className="border-ink-200/60 overflow-x-auto rounded-xl border bg-white">
            <table data-row-click className="w-full min-w-[820px] text-left text-[13px]">
              <thead>
                <tr className="text-ink-500 border-ink-200/60 border-b text-[10px] tracking-wider uppercase">
                  <th className="px-3 py-2 font-medium">Client</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Submitted</th>
                  <th className="px-3 py-2 font-medium">Names</th>
                  <th className="px-3 py-2 font-medium">Needed by</th>
                  <th className="px-3 py-2 font-medium">First arrival</th>
                </tr>
              </thead>
              <tbody className="divide-ink-200/40 divide-y">
                {clients.map((client) => (
                  <tr key={client.clientId} className={client.urgency === "overdue" ? "bg-[#fff5f7]" : ""}>
                    <td className="px-3 py-2.5">
                      {client.salesRequestId ? (
                        <Link href={`/sales/${client.salesRequestId}?from=rooming#rooming`} className="text-ink-900 font-medium hover:underline">
                          {client.client}
                        </Link>
                      ) : (
                        <span className="text-ink-900 font-medium">{client.client}</span>
                      )}
                      <span className="text-ink-500 block text-[11px] font-light">
                        {client.rooms} {client.rooms === 1 ? "room" : "rooms"} · {client.properties.join(", ")}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <Chip style={clientStatus[client.status].style}>{clientStatus[client.status].label(client)}</Chip>
                        {client.urgency && <Chip style={urgencyChip[client.urgency].style}>{urgencyChip[client.urgency].label}</Chip>}
                        {client.extraNights > 0 && <Chip style={extraChip}>+{client.extraNights} extra night{client.extraNights === 1 ? "" : "s"} asked</Chip>}
                      </div>
                      {!client.linkMade && client.status !== "no-link" && <span className="text-ink-500 mt-0.5 block text-[11px] font-light">Typed in by us — no link</span>}
                    </td>
                    <td className="text-ink-700 px-3 py-2.5">
                      {client.submitted ? (
                        <>
                          V{client.submitted.number} · {formatDate(client.submitted.at)}
                          {client.pending > 0 && <span className="block text-[11px] text-[#8a4b00]">{client.pending} change{client.pending === 1 ? "" : "s"} since, not submitted</span>}
                        </>
                      ) : client.pending > 0 ? (
                        <span className="text-[#8a4b00]">Not submitted yet</span>
                      ) : (
                        <span className="text-ink-400">Never</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <Named named={client.named} nights={client.nights} />
                    </td>
                    <td className="px-3 py-2.5">
                      <When day={client.deadline} today={data.today} empty="No hotel deadline" />
                    </td>
                    <td className="px-3 py-2.5">
                      <When day={client.firstArrival} today={data.today} empty="—" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="text-ink-500 text-[12px] font-light">
        A hotel&apos;s deadline is the rooming-list deadline on its contract details. Pressing: past it, or guests already arriving — overdue; within a week of it, or guests within two weeks — urgent; within three weeks, or a month — soon.
      </p>
    </div>
  );
}

function Summary({ title, lines }: { title: string; lines: { n: number; text: string; tone: "good" | "warn" | "bad" }[] }) {
  const tones = { good: "text-[#0a7a47]", warn: "text-[#8a4b00]", bad: "text-[#c03654]" };
  return (
    <div className="border-ink-200/60 rounded-xl border bg-white px-4 py-3">
      <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">{title}</p>
      <ul className="mt-1 space-y-0.5 text-[13px]">
        {lines.map((line) => (
          <li key={line.text} className="text-ink-700">
            <span className={`font-semibold tabular-nums ${line.n ? tones[line.tone] : "text-ink-400"}`}>{line.n}</span> {line.text}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Chip({ style, children }: { style: string; children: React.ReactNode }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${style}`}>{children}</span>;
}

function Named({ named, nights }: { named: number; nights: number }) {
  const share = nights ? named / nights : 0;
  return (
    <div className="w-28">
      <span className="text-ink-700 text-[12px] tabular-nums">
        {named} of {nights} nights
      </span>
      <div className="bg-ink-100 mt-1 h-1.5 overflow-hidden rounded-full">
        <div className={`h-full rounded-full ${share >= 1 ? "bg-[#0a7a47]" : share > 0 ? "bg-[#e09b3d]" : ""}`} style={{ width: `${Math.min(share, 1) * 100}%` }} />
      </div>
    </div>
  );
}

function When({ day, today, empty }: { day: string | null; today: string; empty: string }) {
  if (!day) return <span className="text-ink-400 text-[12px]">{empty}</span>;
  const days = daysFrom(today, day);
  return (
    <span className="text-ink-700 text-[13px] whitespace-nowrap">
      {formatDate(parseDay(day))}
      <span className={`block text-[11px] ${days < 0 ? "text-[#c03654]" : days <= 7 ? "text-[#8a4b00]" : "text-ink-500 font-light"}`}>
        {days === 0 ? "today" : days === 1 ? "tomorrow" : days > 0 ? `in ${days} days` : `${-days} day${days === -1 ? "" : "s"} ago`}
      </span>
    </span>
  );
}
