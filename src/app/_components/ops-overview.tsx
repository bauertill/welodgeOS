"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { Button, FormError, friendlyError, Input, Select } from "~/app/_components/form";
import { parseDay } from "~/lib/dates";
import { formatDay } from "~/lib/format";
import { isToBeConfirmed, roomingExtraFields, stayEndReasons, travelFields, type Guest } from "~/lib/rooming";
import { workbook } from "~/lib/xlsx";
import { api, type RouterOutputs } from "~/trpc/react";

type Row = RouterOutputs["rooming"]["eventOverview"]["rows"][number];
type When = "today" | "tomorrow" | "week" | "period" | "all";
type What = "moves" | "arrivals" | "departures" | "in-house";
type Phase = "before" | "during";
type Focus = "names" | "flights" | "outside" | "asks" | "turnover" | "arriving" | "leaving" | "in-house";
type SortKey = "date" | "status" | "property" | "client" | "room" | "contracted" | "actual" | "guests";
type Colour = { dot: string; tag: string };

/**
 * The event's overview, first on Operations (doc §6.13, the owner 2026-12-09: "which property, which
 * client is checking in today or tomorrow or within the week, in one list … our team is used to
 * seeing a comprehensive list of all bookings, guest names etc."). Every booking at every property,
 * for every client — what was contracted, who actually comes, when and on which flight — so nobody
 * opens three rooming lists to see one day.
 *
 * Ami, 2026-12-11: all dates first; a summary that says exactly what to do (which client, how many
 * rooms) and filters to it; any period; sorting; guest changes to clean; a stay changed right here,
 * in a panel, instead of opening the client's list; and a timeline of each room beside the list.
 */

const statusChip: Record<Row["status"], { label: string; style: string }> = {
  "no-names": { label: "No names yet", style: "bg-[#fbd5dc] text-[#8f1d35]" },
  "to-arrive": { label: "To arrive", style: "bg-[#ece9fb] text-[#43369a]" },
  "arriving-today": { label: "Arriving today", style: "bg-[#fde3c4] text-[#8a4b00]" },
  "not-checked-in": { label: "Not checked in", style: "bg-[#c03654] text-white" },
  "in-house": { label: "In house", style: "bg-[#d9f99d] text-[#2f4a00]" },
  "leaving-today": { label: "Leaving today", style: "bg-[#fde3c4] text-[#8a4b00]" },
  "checked-out": { label: "Checked out", style: "bg-[#eceef2] text-[#5b6270]" },
};
const statusOrder = Object.keys(statusChip);

/** A colour per client, the same on the cards, the tags and the bars. */
const clientColours: Colour[] = [
  { dot: "#3fb68b", tag: "bg-[#dcf3ea] text-[#0f5b40]" },
  { dot: "#e0789a", tag: "bg-[#fbe0e8] text-[#7a1d3c]" },
  { dot: "#7c6bd6", tag: "bg-[#ebe8fc] text-[#33247e]" },
  { dot: "#e8a23a", tag: "bg-[#fcecd2] text-[#6b4300]" },
  { dot: "#4a9fd8", tag: "bg-[#dcecf9] text-[#14476e]" },
  { dot: "#9a9a3a", tag: "bg-[#f0f0d6] text-[#4b4b10]" },
];

const DAY = 86_400_000;
const plusDays = (day: string, days: number) => new Date(parseDay(day).getTime() + days * DAY).toISOString().slice(0, 10);
const short = (day: string) => formatDay(parseDay(day));
const stayOf = (row: Row) => (row.actual ?? row.contracted)!;
const missingFlight = (row: Row) => row.guests.filter((guest) => !guest.flight).length;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What each summary card counts, and the rows it filters the list to. */
function focusTest(focus: Focus, today: string): (row: Row) => boolean {
  switch (focus) {
    case "names":
      return (row) => row.status === "no-names";
    case "flights":
      return (row) => row.actual !== null && row.actual.checkIn >= today && missingFlight(row) > 0;
    case "outside":
      return (row) => row.extraNights > 0;
    case "asks":
      return (row) => Boolean(row.notes?.trim());
    case "turnover":
      return (row) => row.changeOut === today || row.changeIn === today;
    case "arriving":
      return (row) => stayOf(row).checkIn === today;
    case "leaving":
      return (row) => stayOf(row).checkOut === today;
    case "in-house":
      return (row) => stayOf(row).checkIn <= today && stayOf(row).checkOut > today;
  }
}

const focusWords: Record<Focus, string> = {
  names: "rooms with no names yet",
  flights: "stays with a guest's flight missing",
  outside: "stays with nights outside the contract",
  asks: "stays with a note from the client",
  turnover: "guest changes today",
  arriving: "arrivals today",
  leaving: "departures today",
  "in-house": "rooms in house tonight",
};

export function OpsOverview({ eventId }: { eventId: string }) {
  const overview = api.rooming.eventOverview.useQuery({ eventId });
  // All dates first (Ami, 2026-12-11).
  const [when, setWhen] = useState<When>("all");
  const [what, setWhat] = useState<What>("moves");
  const [period, setPeriod] = useState<{ from: string; to: string }>({ from: "", to: "" });
  const [property, setProperty] = useState("");
  const [client, setClient] = useState("");
  const [search, setSearch] = useState("");
  const [focus, setFocus] = useState<Focus | null>(null);
  const [phase, setPhase] = useState<Phase | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "date", desc: false });
  const [view, setView] = useState<"list" | "timeline">("list");
  const [open, setOpen] = useState<string | null>(null);
  const data = overview.data;
  const today = data?.today ?? "";

  const range = useMemo<[string, string] | null>(() => {
    if (!today || when === "all") return null;
    if (when === "today") return [today, today];
    if (when === "tomorrow") return [plusDays(today, 1), plusDays(today, 1)];
    if (when === "period") return period.from || period.to ? [period.from || "0000-01-01", period.to || "9999-12-31"] : null;
    return [today, plusDays(today, 6)];
  }, [today, when, period]);

  const clientsAll = useMemo(() => [...new Set((data?.rows ?? []).map((row) => row.client))].sort((a, b) => a.localeCompare(b)), [data]);
  const colourOf = (name: string): Colour => clientColours[Math.max(0, clientsAll.indexOf(name)) % clientColours.length]!;

  const rows = useMemo(() => {
    const words = search.trim().toLowerCase();
    const focused = focus && today ? focusTest(focus, today) : null;
    const list = (data?.rows ?? []).filter((row) => {
      if (property && row.propertyId !== property) return false;
      if (client && row.client !== client) return false;
      if (focused && !focused(row)) return false;
      if (words) {
        const text = [row.property, row.town, row.client, row.roomType, row.unit, row.notes, ...row.memos, ...row.guests.map((guest) => `${guest.name} ${guest.email ?? ""} ${guest.airport ?? ""} ${guest.flight ?? ""}`)].join(" ").toLowerCase();
        if (!text.includes(words)) return false;
      }
      if (!range) return true;
      const [from, to] = range;
      const { checkIn, checkOut } = stayOf(row);
      // A period picked: every booking with a night in it (Ami: "the availability for a specific period for a specific client").
      if (when === "period") return checkIn <= to && checkOut > from;
      const arrives = checkIn >= from && checkIn <= to;
      const leaves = checkOut >= from && checkOut <= to;
      if (what === "arrivals") return arrives;
      if (what === "departures") return leaves;
      if (what === "in-house") return checkIn <= to && checkOut > from;
      return arrives || leaves;
    });
    // A–Z or Z–A by any column (Ami, 2026-12-11).
    const value = (row: Row): string => {
      switch (sort.key) {
        case "status":
          return String(statusOrder.indexOf(row.status)).padStart(2, "0");
        case "property":
          return row.property;
        case "client":
          return row.client;
        case "room":
          return `${row.property}|${row.unit.replace(/\d+/g, (n) => n.padStart(6, "0"))}`;
        case "contracted":
          return row.contracted?.checkIn ?? "9999";
        case "actual":
          return row.actual?.checkIn ?? "9999";
        case "guests":
          return row.guests[0]?.name ?? "￿";
        default:
          return stayOf(row).checkIn;
      }
    };
    const sorted = [...list].sort((a, b) => value(a).localeCompare(value(b), undefined, { sensitivity: "base" }));
    return sort.desc ? sorted.reverse() : sorted;
  }, [data, range, when, what, property, client, search, focus, today, sort]);

  if (overview.isLoading) return <p className="text-ink-500 text-sm font-light">Loading the overview…</p>;
  if (!data?.rows.length)
    return (
      <div className="border-ink-200/60 rounded-xl border bg-white p-6 text-[13px] font-light">
        <p className="text-ink-900 font-medium">No bookings yet</p>
        <p className="text-ink-500 mt-1">The overview fills in once rooms are sold to a client at this event, and with guests as their rooming lists come in.</p>
      </div>
    );

  const all = data.rows;
  const firstArrival = all.reduce((min, row) => (stayOf(row).checkIn < min ? stayOf(row).checkIn : min), stayOf(all[0]!).checkIn);
  const shownPhase: Phase = phase ?? (today < firstArrival ? "before" : "during");
  const properties = [...new Map(all.map((row) => [row.propertyId, row.property])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const shown = rows;
  const opened = open ? all.find((row) => row.id === open) : null;
  const pick = (next: Focus) => {
    setFocus(focus === next ? null : next);
    setWhen("all");
  };

  const download = async () => {
    const header = [
      "Status",
      "Property",
      "Town",
      "Client",
      "Room type",
      "Room no.",
      "Contracted check-in",
      "Contracted check-out",
      "Contracted nights",
      "Actual check-in",
      "Actual check-out",
      "Actual nights",
      "Ends early because",
      "Guest change (cleaning)",
      "Occupancy",
      "Cleaning",
      ...[1, 2, 3].flatMap((n) => [`Guest ${n}`, "Gender", "Email", "Airport", "Flight No.", "Landing Time"]),
      "Notes",
      "For the hotel",
    ];
    const guestCells = (row: Row, i: number) => {
      const guest = row.guests[i];
      return [guest?.name ?? null, guest?.gender ?? null, guest?.email ?? null, guest?.airport ?? null, guest?.flight ?? null, guest?.lands ?? null];
    };
    const file = await workbook([
      {
        name: "Overview",
        widths: [14, 28, 14, 16, 18, 10, 12, 12, 8, 12, 12, 8, 22, 14, 9, 12, ...[1, 2, 3].flatMap(() => [22, 7, 26, 9, 11, 10]), 36, 30],
        rows: [
          header,
          ...shown.map((row) =>
            [
              statusChip[row.status].label,
              row.property,
              row.town,
              row.client,
              row.roomType,
              row.unit,
              row.contracted?.checkIn ?? null,
              row.contracted?.checkOut ?? null,
              row.contracted?.nights ?? null,
              row.actual?.checkIn ?? null,
              row.actual?.checkOut ?? null,
              row.actual?.nights ?? null,
              row.endReason,
              row.changeOut ?? null,
              row.occupancy || null,
              row.cleaning,
              ...guestCells(row, 0),
              ...guestCells(row, 1),
              ...guestCells(row, 2),
              [row.notes, ...row.memos].filter(Boolean).join("\n") || null,
              row.hotelNote,
            ].map((cell) => cell ?? null),
          ),
        ],
      },
    ]);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([file as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    link.download = `${data.event} — overview ${today}.xlsx`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const pills = <T extends string>(value: T, set: (one: T) => void, options: readonly (readonly [T, string])[]) => (
    <div className="border-ink-200 flex overflow-hidden rounded-full border bg-white text-[12px]">
      {options.map(([key, label]) => (
        <button key={key} type="button" onClick={() => set(key)} className={`px-3 py-1 ${value === key ? "bg-ink-900 text-white" : "text-ink-700 hover:bg-ink-50"}`}>
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="space-y-4">
      <Summary rows={all} today={today} phase={shownPhase} setPhase={setPhase} focus={focus} pick={pick} colourOf={colourOf} clients={clientsAll} />

      <div className="flex flex-wrap items-center gap-2">
        {pills(view, setView, [
          ["list", "List"],
          ["timeline", "Timeline"],
        ] as const)}
        {pills(
          when,
          (next) => {
            setWhen(next);
            if (next !== "all") setFocus(null);
          },
          [
            ["all", "All dates"],
            ["today", "Today"],
            ["tomorrow", "Tomorrow"],
            ["week", "Next 7 days"],
            ["period", "Pick dates"],
          ] as const,
        )}
        {when === "period" && (
          <span className="flex items-center gap-1 text-[12px]">
            <Input type="date" className="w-auto py-1 text-[12px]" value={period.from} onChange={(e) => setPeriod({ ...period, from: e.target.value })} aria-label="From" />
            –
            <Input type="date" className="w-auto py-1 text-[12px]" value={period.to} onChange={(e) => setPeriod({ ...period, to: e.target.value })} aria-label="To" />
          </span>
        )}
        {when !== "all" &&
          when !== "period" &&
          pills(what, setWhat, [
            ["moves", "Check-ins & check-outs"],
            ["arrivals", "Check-ins"],
            ["departures", "Check-outs"],
            ["in-house", "In house"],
          ] as const)}
        <Select className="w-auto py-1 text-[12px]" value={property} onChange={(e) => setProperty(e.target.value)} aria-label="Property">
          <option value="">Every property</option>
          {properties.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
        <Select className="w-auto py-1 text-[12px]" value={client} onChange={(e) => setClient(e.target.value)} aria-label="Client">
          <option value="">Every client</option>
          {clientsAll.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </Select>
        <Input className="w-56 py-1 text-[13px]" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Guest, flight, airport, room…" />
        <button type="button" onClick={() => void download()} disabled={!shown.length} className="text-brand-700 ml-auto text-[12px] hover:underline disabled:opacity-40">
          ⬇ Excel of these {shown.length}
        </button>
      </div>
      {focus && (
        <p className="text-ink-700 text-[12px]">
          Showing only <span className="font-medium">{focusWords[focus]}</span> ·{" "}
          <button type="button" onClick={() => setFocus(null)} className="text-brand-700 hover:underline">
            show everything
          </button>
        </p>
      )}

      {shown.length === 0 ? (
        <p className="text-ink-500 rounded-xl bg-white px-4 py-3 text-[13px] font-light">
          {when === "all" || when === "period"
            ? "Nothing matches."
            : `No ${what === "arrivals" ? "check-ins" : what === "departures" ? "check-outs" : what === "in-house" ? "one in house" : "check-ins or check-outs"} ${when === "today" ? "today" : when === "tomorrow" ? "tomorrow" : "in the next 7 days"}.`}
        </p>
      ) : view === "timeline" ? (
        <Timeline rows={shown} all={all} today={today} colourOf={colourOf} onOpen={setOpen} />
      ) : (
        <div className="border-ink-200/60 overflow-x-auto rounded-xl border bg-white">
          <table data-row-click className="w-full min-w-[1180px] text-left text-[13px]">
            <thead>
              <tr className="text-ink-500 border-ink-200/60 border-b text-[10px] tracking-wider uppercase">
                {(
                  [
                    ["status", "Status", "w-[8rem]"],
                    ["property", "Property", "w-[13rem]"],
                    ["client", "Client", "w-[8rem]"],
                    ["room", "Room", "w-[9rem]"],
                    ["contracted", "Contracted", "w-[8rem]"],
                    ["actual", "Actual", "w-[9.5rem]"],
                    ["guests", "Guests · arriving", ""],
                  ] as const
                ).map(([key, label, width]) => (
                  <th key={key} className={`px-3 py-2 font-medium ${width}`}>
                    <button
                      type="button"
                      onClick={() => setSort(sort.key === key ? { key, desc: !sort.desc } : { key, desc: false })}
                      className={`hover:text-ink-900 flex items-center gap-1 uppercase ${sort.key === key ? "text-ink-900" : ""}`}
                      title="Sort A–Z; click again for Z–A"
                    >
                      {label}
                      <span className="text-[9px]">{sort.key === key ? (sort.desc ? "▼" : "▲") : "↕"}</span>
                    </button>
                  </th>
                ))}
                <th className="w-[10rem] px-3 py-2 font-medium">Cleaning</th>
                <th className="px-3 py-2 font-medium">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-ink-100 divide-y">
              {shown.map((row) => {
                const differs = row.actual && row.contracted && (row.actual.checkIn !== row.contracted.checkIn || row.actual.checkOut !== row.contracted.checkOut);
                return (
                  <tr key={row.id} onClick={() => setOpen(row.id)} className={`hover:bg-ink-50 cursor-pointer align-top ${open === row.id ? "bg-brand-50/60" : ""}`} title="See and change this stay">
                    <td className="px-3 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${statusChip[row.status].style}`}>{statusChip[row.status].label}</span>
                    </td>
                    <td className="px-3 py-2">
                      <p className="text-ink-900 font-medium">{row.property}</p>
                      {row.town && <p className="text-ink-500 text-[12px] font-light">{row.town}</p>}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`rounded px-1.5 py-0.5 text-[12px] font-medium whitespace-nowrap ${colourOf(row.client).tag}`}>{row.client}</span>
                    </td>
                    <td className="px-3 py-2">
                      <p className="text-ink-900">{row.unit}</p>
                      <p className="text-ink-500 text-[12px] font-light">{row.roomType}</p>
                    </td>
                    <td className="text-ink-700 px-3 py-2 whitespace-nowrap">
                      {row.contracted ? (
                        <>
                          {short(row.contracted.checkIn)} – {short(row.contracted.checkOut)}
                          <span className="text-ink-400 block text-[11px]">{row.contracted.nights} nights</span>
                        </>
                      ) : (
                        <span className="text-[12px] text-[#8a4b00]">Beyond the booking</span>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {row.actual ? (
                        <span className={differs ? "font-medium text-[#8a4b00]" : "text-ink-900"}>
                          {short(row.actual.checkIn)} – {short(row.actual.checkOut)}
                          <span className="text-ink-400 block text-[11px] font-normal">{row.actual.nights} nights</span>
                          {row.extraNights > 0 && <span className="block text-[11px] font-medium text-[#c2410c]">{plural(row.extraNights, "night")} outside the contract</span>}
                          {row.endReason && <span className="block text-[11px] font-medium text-[#8a4b00]">{row.endReason}</span>}
                        </span>
                      ) : (
                        <span className="text-ink-400">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {row.guests.length ? (
                        row.guests.map((guest, i) => (
                          <p key={i} className="text-ink-900">
                            {guest.name}
                            {guest.gender && <span className="text-ink-500 text-[12px] font-light"> · {guest.gender}</span>}
                            {guest.email && <span className="text-ink-500 block text-[11px] font-light">{guest.email}</span>}
                            {/* Each guest's own arrival — the flight number first, to follow a delay (2026-12-09). */}
                            {guest.airport || guest.flight || guest.lands ? (
                              <span className="block text-[12px] whitespace-nowrap">
                                ✈ {guest.flight && <span className="font-medium">{guest.flight}</span>}
                                {guest.airport && (
                                  <span className="text-ink-600">
                                    {guest.flight ? " · " : ""}
                                    {guest.airport}
                                  </span>
                                )}
                                {guest.lands && <span className="text-ink-500 font-light"> · lands {guest.lands}</span>}
                              </span>
                            ) : (
                              <span className="block text-[11px] font-light text-[#b4233f]">no flight yet</span>
                            )}
                          </p>
                        ))
                      ) : (
                        <span className="text-[#b4233f]">No names yet</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-[12px]">
                      {/* Guest changes, to clean (Ami, 2026-12-11: seen on the client's list, so here too). */}
                      {row.changeOut && <span className="mb-0.5 block rounded border border-[#bcd0f5] bg-[#f1f6ff] px-1.5 py-0.5 text-[#2a4f9c]">🧹 Guest change {short(row.changeOut)} — clean before the next guest</span>}
                      {row.changeIn && !row.changeOut && <span className="mb-0.5 block text-[#2a4f9c]">Comes in after a guest change {short(row.changeIn)}</span>}
                      {row.cleaning && <span className="text-ink-600 block">{row.cleaning}</span>}
                    </td>
                    <td className="text-ink-700 max-w-[16rem] px-3 py-2 text-[12px]">
                      {row.notes ?? ""}
                      {row.hotelNote && <span className="mt-0.5 block rounded border border-[#bcd0f5] bg-[#f5f8ff] px-1.5 py-0.5 text-[11px] text-[#2a4f9c]">For the hotel: {row.hotelNote}</span>}
                      {row.memos.map((memo) => (
                        <span key={memo} className="mt-0.5 block rounded border border-[#f0d77a] bg-[#fffbe6] px-1.5 py-0.5 text-[11px] text-[#5c4500]">
                          {memo}
                        </span>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {opened && <StayPanel key={opened.id} row={opened} colour={colourOf(opened.client)} onClose={() => setOpen(null)} />}
    </div>
  );
}

/**
 * What needs doing, in numbers that say what they count (Ami, 2026-12-11: "11 no names: which
 * client? 11 rooms? 11 nights?"): before the event — rooms with no names, guests with no flight,
 * nights outside the contract, client notes; during it — guest changes, arrivals, departures, in
 * house. Each split by client; a click filters the list to it.
 */
function Summary({
  rows,
  today,
  phase,
  setPhase,
  focus,
  pick,
  colourOf,
  clients,
}: {
  rows: Row[];
  today: string;
  phase: Phase;
  setPhase: (phase: Phase) => void;
  focus: Focus | null;
  pick: (focus: Focus) => void;
  colourOf: (client: string) => Colour;
  clients: string[];
}) {
  const split = (list: Row[], weight: (row: Row) => number = () => 1) => {
    const by = new Map<string, number>();
    for (const row of list) by.set(row.client, (by.get(row.client) ?? 0) + weight(row));
    return [...by.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  };
  const earliest = (list: Row[]) => list.map((row) => stayOf(row).checkIn).sort()[0];
  const of = (focus: Focus) => rows.filter(focusTest(focus, today));
  type Card = { focus: Focus; icon: string; tone: string; n: number; unit: string; label: string; parts: [string, number][]; detail: string | null; urgent?: boolean };
  const cards: Card[] = [];
  if (phase === "before") {
    const names = of("names");
    const flights = of("flights");
    const outside = of("outside");
    const asks = of("asks");
    const firstNames = earliest(names);
    const firstFlight = earliest(flights);
    const note = asks[0]?.notes ?? "";
    cards.push(
      { focus: "names", icon: "👤", tone: "bg-[#fde4ea]", n: names.length, unit: "room", label: "Names missing", parts: split(names), detail: firstNames ? `First arrival ${short(firstNames)}` : null, urgent: names.length > 0 },
      { focus: "flights", icon: "✈", tone: "bg-[#fcecd2]", n: flights.reduce((sum, row) => sum + missingFlight(row), 0), unit: "guest", label: "Flights missing", parts: split(flights, missingFlight), detail: firstFlight ? `First arrival ${short(firstFlight)}` : null },
      {
        focus: "outside",
        icon: "📅",
        tone: "bg-[#fcecd2]",
        n: outside.reduce((sum, row) => sum + row.extraNights, 0),
        unit: "night",
        label: "Outside the contract",
        parts: split(outside, (row) => row.extraNights),
        detail: outside[0] ? `${outside[0].unit} · ${outside[0].guests[0]?.name ?? outside[0].property}${outside.length > 1 ? ` and ${outside.length - 1} more` : ""}` : null,
      },
      { focus: "asks", icon: "💬", tone: "bg-[#ebe8fc]", n: asks.length, unit: "note", label: "Client notes", parts: split(asks), detail: note ? `“${note.slice(0, 60)}${note.length > 60 ? "…" : ""}”` : null },
    );
  } else {
    const turnover = rows.filter((row) => row.changeOut === today);
    cards.push(
      { focus: "turnover", icon: "⇄", tone: "bg-[#fbe3d9]", n: turnover.length, unit: "room", label: "Guest change today", parts: split(turnover), detail: turnover.length ? "Clean between out and in" : null, urgent: turnover.length > 0 },
      { focus: "arriving", icon: "→", tone: "bg-[#dcf3ea]", n: of("arriving").length, unit: "room", label: "Arriving today", parts: split(of("arriving")), detail: null },
      { focus: "leaving", icon: "←", tone: "bg-[#eceef2]", n: of("leaving").length, unit: "room", label: "Leaving today", parts: split(of("leaving")), detail: null },
      { focus: "in-house", icon: "🛏", tone: "bg-[#ebe8fc]", n: of("in-house").length, unit: "room", label: "In house tonight", parts: split(of("in-house")), detail: null },
    );
  }
  return (
    <div className="border-ink-200/60 rounded-xl border bg-white px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="border-ink-200 flex overflow-hidden rounded-full border text-[12px]">
          {(
            [
              ["before", "Before the event"],
              ["during", "During the event"],
            ] as const
          ).map(([key, label]) => (
            <button key={key} type="button" onClick={() => setPhase(key)} className={`px-3 py-1 ${phase === key ? "bg-ink-900 text-white" : "text-ink-700 hover:bg-ink-50"}`}>
              {label}
            </button>
          ))}
        </div>
        <p className="text-ink-500 text-[11px] font-light">Today {short(today)} · click a card to list only those</p>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => {
          const total = card.parts.reduce((sum, [, n]) => sum + n, 0);
          return (
            <button
              key={card.focus}
              type="button"
              onClick={() => pick(card.focus)}
              className={`rounded-xl border px-4 py-3 text-left transition-shadow hover:shadow-sm ${focus === card.focus ? "border-brand-400 ring-brand-400/30 ring-2" : card.urgent ? "border-[#f3b3c0]" : "border-ink-200/70"}`}
            >
              <div className="flex items-center gap-2.5">
                <span className={`flex h-9 w-9 items-center justify-center rounded-full text-[15px] ${card.tone}`} aria-hidden>
                  {card.icon}
                </span>
                <p className={`text-2xl font-semibold ${card.urgent ? "text-[#c03654]" : "text-ink-900"}`}>
                  {card.n} <span className="text-ink-600 text-[13px] font-normal">{card.unit + (card.n === 1 ? "" : "s")}</span>
                </p>
              </div>
              <p className="text-ink-800 mt-1 text-[13px] font-medium">{card.label}</p>
              {total > 0 ? (
                <>
                  <div className="bg-ink-100 mt-2 flex h-1.5 overflow-hidden rounded-full">
                    {card.parts.map(([name, n]) => (
                      <span key={name} style={{ width: `${(n / total) * 100}%`, background: colourOf(name).dot }} />
                    ))}
                  </div>
                  <p className="text-ink-700 mt-1.5 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[12px]">
                    {card.parts.map(([name, n]) => (
                      <span key={name} className="flex items-center gap-1">
                        <span className="inline-block h-2 w-2 rounded-sm" style={{ background: colourOf(name).dot }} />
                        {name} {n}
                      </span>
                    ))}
                  </p>
                </>
              ) : (
                <p className="mt-2 text-[12px] text-[#0a7a47]">✓ Nothing to do</p>
              )}
              {card.detail && <p className={`mt-1 truncate text-[12px] ${card.urgent ? "text-[#b4233f]" : "text-ink-500"}`}>{card.detail}</p>}
            </button>
          );
        })}
      </div>
      {clients.length > 1 && (
        <p className="text-ink-500 mt-2 flex flex-wrap gap-x-3 text-[11px]">
          {clients.map((name) => (
            <span key={name} className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-sm" style={{ background: colourOf(name).dot }} />
              {name}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

/**
 * Each room as a bar across the event (Ami, 2026-12-11, "a bar style"): its stays as blocks — the
 * guests and dates, a ✈ when the flight is in and a struck one when not, 💬 for a note, 🅿 for a car
 * — today a red line, a guest change marked; on the left where the room stands and what is next.
 */
function Timeline({ rows, all, today, colourOf, onOpen }: { rows: Row[]; all: Row[]; today: string; colourOf: (client: string) => Colour; onOpen: (id: string) => void }) {
  const slots = [...new Set(rows.map((row) => `${row.slotId}|${row.client}`))];
  const span = rows.flatMap((row) => [row.contracted, row.actual]).filter((one): one is NonNullable<typeof one> => Boolean(one));
  const start = span.reduce((min, one) => (one.checkIn < min ? one.checkIn : min), span[0]!.checkIn);
  const end = span.reduce((max, one) => (one.checkOut > max ? one.checkOut : max), span[0]!.checkOut);
  const width = parseDay(end).getTime() - parseDay(start).getTime() || DAY;
  const at = (day: string) => Math.min(100, Math.max(0, ((parseDay(day).getTime() - parseDay(start).getTime()) / width) * 100));
  const showToday = today >= start && today <= end;
  return (
    <div className="border-ink-200/60 rounded-xl border bg-white px-4 py-3">
      <div className="text-ink-600 flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <span>
            <span className="text-[#0a7a47]">✈</span> flight in
          </span>
          <span>
            <span className="text-[#b4233f] line-through">✈</span> no flight yet
          </span>
          <span>🅿 parking</span>
          <span>💬 note</span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-3 w-0.5 bg-[#d9480f]" /> today
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-3 w-3 rounded-sm bg-[#fde4ea]" /> no names yet
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-1 w-3 bg-[#e8952a]" /> outside the contract
          </span>
        </p>
        <p className="text-ink-500">
          {short(start)} – {short(end)} · click a stay to see and change it
        </p>
      </div>
      <div className="divide-ink-100 mt-2 divide-y">
        {slots.map((key) => {
          const [slotId, client] = key.split("|");
          const mine = all.filter((row) => row.slotId === slotId && row.client === client).sort((a, b) => stayOf(a).checkIn.localeCompare(stayOf(b).checkIn));
          const first = mine[0]!;
          const now = mine.find((row) => stayOf(row).checkIn <= today && stayOf(row).checkOut > today);
          const upcoming = mine.find((row) => stayOf(row).checkIn > today);
          const out = mine.find((row) => row.changeOut === today);
          const comes = mine.find((row) => row.changeIn === today);
          const lead = now ?? upcoming ?? mine.at(-1)!;
          const next = now
            ? `Next: ${now.endReason === "Early check-out" ? "early check-out" : "check-out"} ${short(stayOf(now).checkOut)}`
            : upcoming
              ? `Next: check-in ${short(stayOf(upcoming).checkIn)}`
              : "Stay over";
          return (
            <div key={key} className="grid gap-3 py-3 md:grid-cols-[11rem_1fr]">
              <div className="text-[12px]">
                {out ? (
                  <span className="rounded-full bg-[#fbe3d9] px-2 py-0.5 text-[11px] font-medium text-[#8a2c0d]">Turnover today</span>
                ) : (
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${statusChip[lead.status].style}`}>{statusChip[lead.status].label}</span>
                )}
                <p className="text-ink-600 mt-1">{out ? `Out: ${out.guests[0]?.name ?? "—"} → In: ${comes?.guests[0]?.name ?? "next guest"}` : next}</p>
                {mine.some((row) => row.status === "no-names") && <p className="text-[#b4233f]">No guest names</p>}
              </div>
              <div className="min-w-0">
                <p className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
                  <span className="text-ink-900 font-medium">{first.property}</span>
                  <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${colourOf(first.client).tag}`}>{first.client}</span>
                  <span className="text-ink-600">
                    {first.unit} · {first.roomType}
                  </span>
                </p>
                <div className="relative mt-1 h-11 rounded-md bg-[#f6f6f8]">
                  {/* What the client bought for the room, faintly. */}
                  {mine
                    .filter((row) => row.contracted)
                    .map((row) => (
                      <div key={`booked-${row.id}`} className="absolute inset-y-0 rounded-md bg-[#efeef6]" style={{ left: `${at(row.contracted!.checkIn)}%`, width: `${at(row.contracted!.checkOut) - at(row.contracted!.checkIn)}%` }} />
                    ))}
                  {mine.map((row) => {
                    const { checkIn, checkOut } = stayOf(row);
                    const nobody = row.status === "no-names";
                    const tbc = nobody && row.guestRecords.some((guest) => isToBeConfirmed(`${guest.firstName} ${guest.lastName}`));
                    const flightsIn = row.guests.length > 0 && missingFlight(row) === 0;
                    const car = row.guestRecords.some((guest) => guest.car?.trim());
                    const past = checkOut <= today;
                    return (
                      <button
                        key={row.id}
                        type="button"
                        onClick={() => onOpen(row.id)}
                        title={`${row.guests.map((guest) => guest.name).join(", ") || "No names yet"} · ${short(checkIn)} – ${short(checkOut)}${row.notes ? ` · ${row.notes}` : ""}`}
                        className={`hover:ring-brand-400 absolute inset-y-0.5 overflow-hidden rounded-md border px-1.5 text-left hover:ring-2 ${tbc ? "border-[#f1d3a8] bg-[#fcecd2] text-[#6b4300]" : nobody ? "border-[#f3c1cd] bg-[#fde4ea] text-[#8f1d35]" : "border-[#d8d3f6] bg-[#ebe8fc] text-[#33247e]"} ${past ? "opacity-55" : ""}`}
                        style={{ left: `${at(checkIn)}%`, width: `${Math.max(at(checkOut) - at(checkIn), 1.5)}%` }}
                      >
                        <span className="flex items-center gap-1 truncate text-[12px] leading-tight font-medium">
                          <span className="truncate">{row.guests.map((guest) => guest.name).join(", ") || (tbc ? "Guest TBC" : "No names yet")}</span>
                          {row.guests.length > 0 && (flightsIn ? <span className="text-[#0a7a47]">✈</span> : <span className="text-[#b4233f] line-through">✈</span>)}
                          {car && <span>🅿</span>}
                          {row.notes?.trim() && <span>💬</span>}
                        </span>
                        <span className="block truncate text-[11px] leading-tight opacity-80">
                          {short(checkIn)} – {short(checkOut)}
                        </span>
                        {row.extraNights > 0 && <span className="absolute inset-x-0 bottom-0 h-1 bg-[#e8952a]" title={`${plural(row.extraNights, "night")} outside the contract`} />}
                      </button>
                    );
                  })}
                  {showToday && <div className="pointer-events-none absolute -inset-y-1 w-0.5 bg-[#d9480f]" style={{ left: `${at(today)}%` }} />}
                </div>
                {mine
                  .filter((row) => row.changeOut)
                  .map((row) => (
                    <p key={`change-${row.id}`} className="mt-0.5 text-[11px] text-[#2a4f9c]">
                      🧹 Guest change {short(row.changeOut!)} — clean between out and in
                    </p>
                  ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * A stay opened from the overview (Ami, 2026-12-11: "when we click one row, it jumps to the client
 * page and it takes a few sec … ideally we can change the info directly"): the stay, its guests and
 * the rest, changed here and saved to the client's rooming list — as on that list, in its history.
 */
function StayPanel({ row, colour, onClose }: { row: Row; colour: Colour; onClose: () => void }) {
  const utils = api.useUtils();
  const [saved, setSaved] = useState(false);
  const save = api.rooming.saveStay.useMutation({
    onSuccess: () => {
      void utils.rooming.invalidate();
      setSaved(true);
    },
  });
  const blank: Guest = { firstName: "", lastName: "" };
  const [draft, setDraft] = useState(() => ({
    checkIn: stayOf(row).checkIn,
    checkOut: stayOf(row).checkOut,
    guests: row.guestRecords.length ? row.guestRecords : [blank],
    endReason: row.endReasonKey ?? "",
    notes: row.notes ?? "",
    hotelNote: row.hotelNote ?? "",
  }));
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  const change = (next: typeof draft) => {
    setSaved(false);
    setDraft(next);
  };
  const fullName = (guest: Guest) => [guest.firstName, guest.lastName].filter(Boolean).join(" ");
  const setGuest = (i: number, next: Guest) => change({ ...draft, guests: draft.guests.map((one, j) => (j === i ? next : one)) });
  const setName = (i: number, value: string) => {
    const words = value.split(" ");
    const last = words.length > 1 ? words.pop()! : "";
    setGuest(i, { ...draft.guests[i]!, firstName: words.join(" "), lastName: last });
  };
  const box = "border-ink-200 placeholder:text-ink-300 focus:border-brand-400 w-full min-w-0 rounded-md border bg-white px-2 py-1 text-[13px] text-ink-900 outline-none";
  const early = Boolean(row.contracted && draft.checkOut < row.contracted.checkOut);
  const go = () => {
    if (!row.salesRequestId) return;
    save.mutate({
      salesRequestId: row.salesRequestId,
      id: row.stayId ?? undefined,
      slotId: row.slotId,
      checkIn: draft.checkIn,
      checkOut: draft.checkOut,
      guests: draft.guests
        .filter((guest) => fullName(guest).trim())
        .map((guest) => {
          const kept: Guest = { firstName: guest.firstName.trim(), lastName: guest.lastName.trim() };
          for (const field of [...roomingExtraFields.filter((one) => row.fields.includes(one.key)), ...travelFields]) {
            const value = guest[field.key]?.trim();
            if (value) kept[field.key] = value;
          }
          return kept;
        }),
      endReason: early && draft.endReason ? (draft.endReason as "NEXT_GUEST" | "GAP" | "EARLY_DEPARTURE") : null,
      notes: draft.notes,
      hotelNote: draft.hotelNote,
    });
  };
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/10" onClick={onClose} aria-hidden />
      <aside className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[26rem] flex-col overflow-y-auto bg-white shadow-2xl" role="dialog" aria-label="The stay">
        <div className="border-ink-100 flex items-start justify-between gap-3 border-b px-5 py-4">
          <div className="min-w-0">
            <p className="text-ink-900 truncate text-lg font-semibold">{row.guests.map((guest) => guest.name).join(", ") || "No names yet"}</p>
            <p className="text-ink-600 text-[13px]">
              {row.property} · {row.unit} · {row.roomType}
            </p>
            <span className={`mt-1 inline-block rounded px-1.5 py-0.5 text-[12px] font-medium ${colour.tag}`}>{row.client}</span>
          </div>
          <button type="button" onClick={onClose} className="text-ink-500 hover:text-ink-900 rounded-full px-2 text-xl" aria-label="Close">
            ×
          </button>
        </div>
        <div className="flex-1 space-y-4 px-5 py-4 text-[13px]">
          <section>
            <p className="text-ink-500 text-[11px] font-medium tracking-wide uppercase">📅 Stay</p>
            <div className="mt-1 grid grid-cols-2 gap-2">
              <label className="text-ink-500 text-[11px]">
                Check-in
                <input type="date" value={draft.checkIn} onChange={(e) => change({ ...draft, checkIn: e.target.value })} className={box} />
              </label>
              <label className="text-ink-500 text-[11px]">
                Check-out
                <input type="date" value={draft.checkOut} onChange={(e) => change({ ...draft, checkOut: e.target.value })} className={box} />
              </label>
            </div>
            <dl className="text-ink-600 mt-2 grid grid-cols-[1fr_auto] gap-y-0.5 text-[12px]">
              {row.contracted && (
                <>
                  <dt>Contracted</dt>
                  <dd className="text-right">
                    {short(row.contracted.checkIn)} – {short(row.contracted.checkOut)} · {plural(row.contracted.nights, "night")}
                  </dd>
                </>
              )}
              {row.extraNights > 0 && (
                <>
                  <dt>Outside the contract</dt>
                  <dd className="text-right font-medium text-[#c2410c]">{plural(row.extraNights, "night")}</dd>
                </>
              )}
              {row.changeOut && (
                <>
                  <dt>Guest change</dt>
                  <dd className="text-right text-[#2a4f9c]">🧹 {short(row.changeOut)} — clean</dd>
                </>
              )}
            </dl>
            {early && (
              <label className="text-ink-500 mt-2 block text-[11px]">
                Leaves before the booking ends — why?
                <select value={draft.endReason} onChange={(e) => change({ ...draft, endReason: e.target.value })} className={box}>
                  <option value="">Not given</option>
                  {stayEndReasons.map((reason) => (
                    <option key={reason.key} value={reason.key}>
                      {reason.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </section>
          {draft.guests.map((guest, i) => (
            <section key={i} className="border-ink-100 border-t pt-3">
              <p className="text-ink-500 text-[11px] font-medium tracking-wide uppercase">👤 Guest {draft.guests.length > 1 ? i + 1 : ""}</p>
              <input value={fullName(guest)} onChange={(e) => setName(i, e.target.value)} placeholder="Full name" aria-label={`Guest ${i + 1} name`} className={`${box} mt-1 text-[14px]`} />
              <div className="mt-1.5 grid grid-cols-[6.5rem_1fr] items-center gap-x-2 gap-y-1 text-[12px]">
                {roomingExtraFields
                  .filter((field) => row.fields.includes(field.key))
                  .map((field) => (
                  <label key={field.key} className="contents">
                    <span className={!guest[field.key]?.trim() && field.key !== "car" ? "text-[#b4233f]" : "text-ink-500"}>{field.key === "car" ? "🅿 Car plate" : field.label}</span>
                    <input value={guest[field.key] ?? ""} onChange={(e) => setGuest(i, { ...guest, [field.key]: e.target.value })} placeholder={field.key === "car" ? "If they park" : "Missing"} className={box} />
                  </label>
                ))}
                {travelFields.map((field) => (
                  <label key={field.key} className="contents">
                    <span className={!guest[field.key]?.trim() && field.key === "flight" ? "text-[#b4233f]" : "text-ink-500"}>{field.key === "airport" ? "✈ Airport" : field.label}</span>
                    <input value={guest[field.key] ?? ""} onChange={(e) => setGuest(i, { ...guest, [field.key]: e.target.value })} placeholder={field.key === "flight" ? "No flight yet" : ""} className={box} />
                  </label>
                ))}
              </div>
            </section>
          ))}
          {draft.guests.length < Math.max(row.capacity, 1) && (
            <button type="button" onClick={() => change({ ...draft, guests: [...draft.guests, blank] })} className="text-brand-700 text-[12px] hover:underline">
              + another guest in this room
            </button>
          )}
          <section className="border-ink-100 border-t pt-3">
            <p className="text-ink-500 text-[11px] font-medium tracking-wide uppercase">💬 Notes</p>
            <textarea value={draft.notes} onChange={(e) => change({ ...draft, notes: e.target.value })} rows={3} className={`${box} mt-1`} placeholder="Requests, late arrival…" />
            <p className="mt-2 text-[11px] font-medium tracking-wide text-[#2a4f9c] uppercase">For the hotel</p>
            <textarea
              value={draft.hotelNote}
              onChange={(e) => change({ ...draft, hotelNote: e.target.value })}
              rows={2}
              className={`${box} mt-1 !border-[#bcd0f5] !bg-[#f5f8ff]`}
              placeholder="Goes on the hotel's list — the notes above never do"
            />
            {row.memos.map((memo) => (
              <p key={memo} className="mt-1 rounded border border-[#f0d77a] bg-[#fffbe6] px-1.5 py-0.5 text-[11px] text-[#5c4500]">
                {memo}
              </p>
            ))}
          </section>
        </div>
        <div className="border-ink-100 sticky bottom-0 space-y-2 border-t bg-white px-5 py-3">
          {save.error && <FormError message={friendlyError(save.error)} />}
          <div className="flex items-center justify-between gap-3">
            {row.salesRequestId ? (
              <Link href={`/sales/${row.salesRequestId}?from=rooming#rooming`} className="text-brand-700 text-[12px] hover:underline">
                Their whole rooming list →
              </Link>
            ) : (
              <span className="text-ink-500 text-[12px]">No sales request — cannot be named here</span>
            )}
            <Button type="button" disabled={!row.salesRequestId || save.isPending} onClick={go}>
              {save.isPending ? "Saving…" : saved ? "✓ Saved" : "Save"}
            </Button>
          </div>
          <p className="text-ink-400 text-[11px] font-light">Saved to {row.client}&rsquo;s rooming list and in its history as changed by you; it goes to the hotel with the master list&rsquo;s next version.</p>
        </div>
      </aside>
    </>
  );
}
