"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { Input, Select } from "~/app/_components/form";
import { parseDay } from "~/lib/dates";
import { formatDay } from "~/lib/format";
import { workbook } from "~/lib/xlsx";
import { api, type RouterOutputs } from "~/trpc/react";

type Row = RouterOutputs["rooming"]["eventOverview"]["rows"][number];
type When = "today" | "tomorrow" | "week" | "all";
type What = "moves" | "arrivals" | "departures" | "in-house";

/**
 * The event's overview, first on Operations (doc §6.13, the owner 2026-12-09: "which property, which
 * client is checking in today or tomorrow or within the week, in one list … our team is used to
 * seeing a comprehensive list of all bookings, guest names etc."). Every booking at every property,
 * for every client — what was contracted, who actually comes, when and on which flight — so nobody
 * opens three rooming lists to see one day.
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

const plusDays = (day: string, days: number) => new Date(parseDay(day).getTime() + days * 86_400_000).toISOString().slice(0, 10);
const short = (day: string) => formatDay(parseDay(day));
const stayOf = (row: Row) => (row.actual ?? row.contracted)!;

export function OpsOverview({ eventId }: { eventId: string }) {
  const router = useRouter();
  const overview = api.rooming.eventOverview.useQuery({ eventId });
  const [when, setWhen] = useState<When>("today");
  const [what, setWhat] = useState<What>("moves");
  const [property, setProperty] = useState("");
  const [client, setClient] = useState("");
  const [search, setSearch] = useState("");
  const data = overview.data;
  const today = data?.today ?? "";

  const range = useMemo<[string, string] | null>(() => {
    if (!today || when === "all") return null;
    if (when === "today") return [today, today];
    if (when === "tomorrow") return [plusDays(today, 1), plusDays(today, 1)];
    return [today, plusDays(today, 6)];
  }, [today, when]);

  const rows = useMemo(() => {
    const words = search.trim().toLowerCase();
    return (data?.rows ?? []).filter((row) => {
      if (property && row.propertyId !== property) return false;
      if (client && row.client !== client) return false;
      if (words) {
        const text = [row.property, row.town, row.client, row.roomType, row.unit, row.notes, ...row.memos, ...row.guests.map((guest) => `${guest.name} ${guest.email ?? ""} ${guest.airport ?? ""} ${guest.flight ?? ""}`)].join(" ").toLowerCase();
        if (!text.includes(words)) return false;
      }
      if (!range) return true;
      const [from, to] = range;
      const { checkIn, checkOut } = stayOf(row);
      const arrives = checkIn >= from && checkIn <= to;
      const leaves = checkOut >= from && checkOut <= to;
      if (what === "arrivals") return arrives;
      if (what === "departures") return leaves;
      if (what === "in-house") return checkIn <= to && checkOut > from;
      return arrives || leaves;
    });
  }, [data, range, what, property, client, search]);

  if (overview.isLoading) return <p className="text-ink-500 text-sm font-light">Loading the overview…</p>;
  if (!data?.rows.length)
    return (
      <div className="border-ink-200/60 rounded-xl border bg-white p-6 text-[13px] font-light">
        <p className="text-ink-900 font-medium">No bookings yet</p>
        <p className="text-ink-500 mt-1">The overview fills in once rooms are sold to a client at this event, and with guests as their rooming lists come in.</p>
      </div>
    );

  const all = data.rows;
  const count = (test: (row: Row) => boolean) => all.filter(test).length;
  const tomorrow = plusDays(today, 1);
  const tiles = [
    { label: "Arriving today", n: count((row) => stayOf(row).checkIn === today), go: () => (setWhen("today"), setWhat("arrivals")) },
    { label: "Arriving tomorrow", n: count((row) => stayOf(row).checkIn === tomorrow), go: () => (setWhen("tomorrow"), setWhat("arrivals")) },
    { label: "Leaving today", n: count((row) => stayOf(row).checkOut === today), go: () => (setWhen("today"), setWhat("departures")) },
    { label: "In house tonight", n: count((row) => stayOf(row).checkIn <= today && stayOf(row).checkOut > today), go: () => (setWhen("today"), setWhat("in-house")) },
    { label: "Booked, no names", n: count((row) => row.status === "no-names"), alert: true, go: () => (setWhen("all"), setWhat("moves"), setSearch(""), setClient(""), setProperty("")) },
  ];
  const properties = [...new Map(all.map((row) => [row.propertyId, row.property])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const clients = [...new Set(all.map((row) => row.client))].sort((a, b) => a.localeCompare(b));
  const shown = rows;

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
      "Occupancy",
      "Cleaning",
      ...[1, 2, 3].flatMap((n) => [`Guest ${n}`, "Gender", "Email", "Airport", "Flight No.", "Landing Time"]),
      "Notes",
    ];
    const guestCells = (row: Row, i: number) => {
      const guest = row.guests[i];
      return [guest?.name ?? null, guest?.gender ?? null, guest?.email ?? null, guest?.airport ?? null, guest?.flight ?? null, guest?.lands ?? null];
    };
    const file = await workbook([
      {
        name: "Overview",
        widths: [14, 28, 14, 16, 18, 10, 12, 12, 8, 12, 12, 8, 22, 9, 12, ...[1, 2, 3].flatMap(() => [22, 7, 26, 9, 11, 10]), 36],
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
            row.occupancy || null,
            row.cleaning,
            ...guestCells(row, 0),
            ...guestCells(row, 1),
            ...guestCells(row, 2),
            [row.notes, ...row.memos].filter(Boolean).join("\n") || null,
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
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {tiles.map((tile) => (
          <button
            key={tile.label}
            type="button"
            onClick={tile.go}
            className={`rounded-xl border px-4 py-3 text-left hover:shadow-sm ${tile.alert && tile.n ? "border-[#f3b3c0] bg-[#fff5f7]" : "border-ink-200/60 bg-white"}`}
          >
            <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">{tile.label}</p>
            <p className={`mt-1 text-2xl font-semibold ${tile.alert && tile.n ? "text-[#c03654]" : "text-ink-900"}`}>{tile.n}</p>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {pills(when, setWhen, [
          ["today", "Today"],
          ["tomorrow", "Tomorrow"],
          ["week", "Next 7 days"],
          ["all", "All dates"],
        ] as const)}
        {when !== "all" &&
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
          {clients.map((name) => (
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

      {shown.length === 0 ? (
        <p className="text-ink-500 rounded-xl bg-white px-4 py-3 text-[13px] font-light">
          {when === "all" ? "Nothing matches." : `No ${what === "arrivals" ? "check-ins" : what === "departures" ? "check-outs" : what === "in-house" ? "one in house" : "check-ins or check-outs"} ${when === "today" ? "today" : when === "tomorrow" ? "tomorrow" : "in the next 7 days"}.`}
        </p>
      ) : (
        <div className="border-ink-200/60 overflow-x-auto rounded-xl border bg-white">
          <table data-row-click className="w-full min-w-[1180px] text-left text-[13px]">
            <thead>
              <tr className="text-ink-500 border-ink-200/60 border-b text-[10px] tracking-wider uppercase">
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Property</th>
                <th className="px-3 py-2 font-medium">Client</th>
                <th className="px-3 py-2 font-medium">Room</th>
                <th className="px-3 py-2 font-medium">Contracted</th>
                <th className="px-3 py-2 font-medium">Actual</th>
                <th className="px-3 py-2 font-medium">Guests · arriving</th>
                <th className="px-3 py-2 font-medium">Cleaning</th>
                <th className="px-3 py-2 font-medium">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-ink-100 divide-y">
              {shown.map((row) => {
                const differs = row.actual && row.contracted && (row.actual.checkIn !== row.contracted.checkIn || row.actual.checkOut !== row.contracted.checkOut);
                return (
                  <tr
                    key={row.id}
                    onClick={() => row.salesRequestId && router.push(`/sales/${row.salesRequestId}?from=rooming#rooming`)}
                    className={`align-top ${row.salesRequestId ? "hover:bg-ink-50 cursor-pointer" : ""}`}
                    title={row.salesRequestId ? "Open the client's rooming list" : undefined}
                  >
                    <td className="px-3 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${statusChip[row.status].style}`}>{statusChip[row.status].label}</span>
                    </td>
                    <td className="px-3 py-2">
                      <p className="text-ink-900 font-medium">{row.property}</p>
                      {row.town && <p className="text-ink-500 text-[12px] font-light">{row.town}</p>}
                    </td>
                    <td className="text-ink-800 px-3 py-2">{row.client}</td>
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
                                {guest.airport && <span className="text-ink-600">{guest.flight ? " · " : ""}{guest.airport}</span>}
                                {guest.lands && <span className="text-ink-500 font-light"> · lands {guest.lands}</span>}
                              </span>
                            ) : (
                              <span className="text-ink-400 block text-[11px] font-light">no flight yet</span>
                            )}
                          </p>
                        ))
                      ) : (
                        <span className="text-ink-400">No names yet</span>
                      )}
                    </td>
                    <td className="text-ink-700 px-3 py-2 text-[12px]">{row.cleaning ?? ""}</td>
                    <td className="text-ink-700 max-w-[16rem] px-3 py-2 text-[12px]">
                      {row.notes ?? ""}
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
    </div>
  );
}
