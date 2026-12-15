"use client";

import type { DefectSeverity, DefectStatus } from "generated/prisma";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { ChecklistEditor, cleanChecklist } from "~/app/_components/checklist-editor";
import { CheckInView } from "~/app/_components/check-in-view";
import { CheckOutView } from "~/app/_components/check-out-view";
import { GuestsView } from "~/app/_components/guest-links";
import { OpsCasesView } from "~/app/_components/ops-cases";
import { EventOpsDetails } from "~/app/_components/ops-details";
import { OpsOverview } from "~/app/_components/ops-overview";
import { RoomingOverview } from "~/app/_components/rooming-overview";
import { Button, Field, FormError, friendlyError, Input, Select } from "~/app/_components/form";
import { Popup } from "~/app/_components/popup";
import { dayKey, parseDay } from "~/lib/dates";
import { formatDate } from "~/lib/format";
import {
  compareUnits,
  defectStatusLabels,
  inspectionStatusLabels,
  readinessLabels,
  readinessStyles,
  severityLabels,
  severityOrder,
  severityStyles,
  type ChecklistSection,
  type Readiness,
} from "~/lib/inspections";
import { api, type RouterOutputs } from "~/trpc/react";

/**
 * The event's Operations tab (doc §6.10, Phase 3 step 3): every apartment we
 * hold — and the rooms of any hotel the team adds — where it stands on the way to Ready for check-in, the inspections to
 * plan, and the defect inbox — what to fix, judge, or check.
 */

type Overview = RouterOutputs["inspection"]["overview"];
type Apartment = Overview["apartments"][number];
type InboxDefect = Overview["inbox"][number];
type PendingSuggestion = Overview["suggestions"][number];

export function ReadinessBadge({ readiness }: { readiness: Readiness }) {
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${readinessStyles[readiness]}`}>{readinessLabels[readiness]}</span>;
}

export function SeverityBadge({ severity }: { severity: DefectSeverity }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide whitespace-nowrap uppercase ${severityStyles[severity]}`}>{severityLabels[severity]}</span>;
}

/**
 * A defect's badge: how serious while it is open; once fixed, that it is — so a fixed one never
 * still reads "Fix before check-in" (the owner 2026-11-29).
 */
export function DefectBadge({ defect }: { defect: { severity: DefectSeverity; status: DefectStatus } }) {
  if (defect.status === "CHECKED") return <span className="inline-block rounded-full bg-[#d9f99d] px-2 py-0.5 text-[10px] font-bold tracking-wide whitespace-nowrap text-[#2f4a00] uppercase">✓ Fixed</span>;
  if (defect.status === "FIXED") return <span className="inline-block rounded-full bg-[#fde3c4] px-2 py-0.5 text-[10px] font-bold tracking-wide whitespace-nowrap text-[#8a4b00] uppercase">Fixed — to check</span>;
  return <SeverityBadge severity={defect.severity} />;
}

const unitLabel = (apartment: Pick<Apartment, "unitNumber" | "slotNumber" | "isApartment">) =>
  apartment.unitNumber ? `${apartment.isApartment ? "Apt" : "Room"} ${apartment.unitNumber}` : `#${apartment.slotNumber}`;

const guideSectionOf: Record<OperationsView, string> = {
  overview: "overview",
  calendar: "calendar",
  rooming: "rooming-lists",
  rooms: "pre-inspections",
  defects: "defects",
  "check-in": "check-in",
  guests: "guidelines",
  "check-out": "check-out",
  issues: "call-log",
  requests: "additional-requests",
  "ops-details": "ops-details",
};

export type OperationsView = "overview" | "calendar" | "rooming" | "ops-details" | "check-in" | "check-out" | "rooms" | "defects" | "guests" | "issues" | "requests";

/**
 * The event's Operations, in four views (doc §6.10, the owner 2026-11-29: "the Operations tab is
 * not enough"): the rooms and where each stands, the defects, what the inspectors suggest for the
 * checklists, and a report per property.
 */
export function OperationsArea({ eventId, view }: { eventId: string; view: OperationsView }) {
  const overview = api.inspection.overview.useQuery({ eventId });
  const data = overview.data;
  // Extra nights asked show on the Rooming lists tab (Ami, 2026-12-11: "it's important").
  const rooming = api.rooming.overview.useQuery({ eventId });
  const extraNights = (rooming.data?.extensions ?? []).reduce((sum, one) => sum + one.nights, 0);
  const cases = api.opsCase.counts.useQuery({ eventId });
  const opsDetails = api.opsDetail.forEvent.useQuery({ eventId });
  const views: { slug: OperationsView; label: string; count?: number; alert?: boolean; warn?: boolean; title?: string }[] = [
    // The overview first: every booking, guest and flight in one list (the owner 2026-12-09).
    { slug: "overview", label: "Overview" },
    // Then the calendar (the owner 2026-11-29); checklist suggestions wait on the Defects view.
    { slug: "calendar", label: "Calendar" },
    // What the hotels have and what the clients have sent us — before anyone arrives (the owner 2026-11-30).
    { slug: "rooming", label: "Rooming lists", count: extraNights, warn: extraNights > 0, title: extraNights ? `${extraNights} extra night${extraNights === 1 ? "" : "s"} asked` : undefined },
    // What is included at each property, and what is still to decide (the team, 2026-12-15).
    { slug: "ops-details", label: "Ops details", count: opsDetails.data?.reduce((sum, one) => sum + one.toDecide, 0), warn: (opsDetails.data ?? []).some((one) => one.toDecide > 0), title: "Lines still to decide" },
    { slug: "rooms", label: "Pre-Inspections", count: data?.apartments.filter((room) => room.inspected).length },
    {
      slug: "defects",
      label: "Defects",
      count: (data?.inbox.length ?? 0) + (data?.canApprove ? (data?.suggestions.length ?? 0) : 0),
      alert: data?.inbox.some((defect) => defect.status === "OPEN" && (defect.severity === "BEFORE_CHECK_IN" || defect.severity === "NOT_SURE")) || (data?.canApprove && (data?.suggestions.length ?? 0) > 0),
    },
    { slug: "check-in", label: "Check-in" },
    // During the stay: calls and messages about problems, and what guests ask for on top (Ami, 2026-12-11).
    { slug: "issues", label: "Call log", count: cases.data?.issues, alert: (cases.data?.urgent ?? 0) > 0 },
    { slug: "requests", label: "Additional requests", count: cases.data?.requests },
    { slug: "guests", label: "Apartment Guidelines" },
    // Last: the end of the stay (the owner 2026-11-30).
    { slug: "check-out", label: "Check-out" },
  ];
  return (
    <div className="space-y-5">
      <nav className="border-ink-200/70 flex gap-1 overflow-x-auto border-b">
        {views.map((one) => {
          const active = one.slug === view;
          return (
            <Link
              key={one.slug}
              href={`/events/${eventId}/operations${one.slug === "overview" ? "" : `/${one.slug}`}`}
              className={`-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-[13px] ${active ? "border-brand-500 text-ink-900 font-medium" : "text-ink-500 hover:text-ink-800 border-transparent"}`}
            >
              {one.label}
              {one.count ? (
                <span className={`rounded-full px-1.5 text-[11px] font-semibold ${one.alert ? "bg-[#c03654] text-white" : one.warn ? "bg-[#ffe45c] text-[#5c4500]" : "bg-ink-100 text-ink-600"}`} title={one.title}>{one.count}</span>
              ) : null}
            </Link>
          );
        })}
        {/* The part of the operations guide about this view (doc §2.11, the owner 2026-11-30). */}
        <Link href={`/guide/operations#${guideSectionOf[view]}`} className="text-brand-700 ml-auto shrink-0 self-center px-3 py-2 text-[12px] hover:underline">
          How this works
        </Link>
      </nav>
      {view === "rooms" && <OperationsBoard eventId={eventId} />}
      {view === "overview" && <OpsOverview eventId={eventId} />}
      {view === "calendar" && <CalendarView eventId={eventId} />}
      {view === "rooming" && <RoomingOverview eventId={eventId} />}
      {view === "check-in" && data && <CheckInView eventId={eventId} timeZone={data?.timeZone ?? null} />}
      {view === "check-out" && data && <CheckOutView eventId={eventId} timeZone={data?.timeZone ?? null} />}
      {view === "defects" && <DefectsView eventId={eventId} />}
      {view === "issues" && <OpsCasesView eventId={eventId} kind="ISSUE" />}
      {view === "requests" && <OpsCasesView eventId={eventId} kind="REQUEST" />}
      {view === "guests" && <GuestsView eventId={eventId} />}
      {view === "ops-details" && <EventOpsDetails eventId={eventId} />}
    </div>
  );
}

function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="border-ink-200/60 rounded-xl border bg-white p-6 text-[13px] font-light">
      <p className="text-ink-900 font-medium">{title}</p>
      <p className="text-ink-500 mt-1">{text}</p>
    </div>
  );
}

/** On the Rooms view: what is waiting elsewhere, one line each. */
function NeedsYou({ eventId, overview }: { eventId: string; overview: Overview | undefined }) {
  if (!overview) return null;
  const stopping = overview.inbox.filter((defect) => defect.status === "OPEN" && (defect.severity === "BEFORE_CHECK_IN" || defect.severity === "NOT_SURE")).length;
  const toCheck = overview.inbox.filter((defect) => defect.status === "FIXED").length;
  const lines = [
    stopping ? { href: "defects", text: `${stopping} defect${stopping === 1 ? "" : "s"} stopping a check-in`, tone: "bad" } : null,
    toCheck ? { href: "defects", text: `${toCheck} fixed, to check`, tone: "warn" } : null,
    overview.suggestions.length ? { href: "defects", text: `${overview.suggestions.length} checklist suggestion${overview.suggestions.length === 1 ? "" : "s"} ${overview.canApprove ? "to approve" : "waiting for approval"}`, tone: "info" } : null,
  ].filter((line): line is { href: string; text: string; tone: string } => line !== null);
  if (!lines.length) return null;
  const tones: Record<string, string> = { bad: "bg-[#fbd5dc] text-[#8f1d35]", warn: "bg-[#fde3c4] text-[#8a4b00]", info: "bg-[#e6f0fb] text-[#1d5fa8]" };
  return (
    <div className="flex flex-wrap gap-2">
      {lines.map((line) => (
        <Link key={line.text} href={`/events/${eventId}/operations/${line.href}`} className={`rounded-full px-3 py-1 text-[12px] font-medium hover:underline ${tones[line.tone]}`}>
          {line.text} →
        </Link>
      ))}
    </div>
  );
}

/**
 * A property with no inspections needed (the owner 2026-11-30: "With hotels that don't need inspections
 * we need to call the hotel the day before to make sure the rooming list matches if we can't go there,
 * otherwise we need to go to the hotel and double check"): each arrival day, its rooming list confirmed
 * with the hotel — by phone, or there — and its task the day before.
 */
function ConfirmWithHotel({ eventId, propertyId, days, onChange }: { eventId: string; propertyId: string; days: Overview["confirmations"][number]["days"]; onChange: () => void }) {
  const tasks = api.inspection.confirmationTasks.useMutation({ onSuccess: onChange });
  const today = dayKey(new Date());
  if (!days.length) return null;
  const missingTask = days.some((one) => one.day >= today && !one.task && !one.confirmedAt);
  const done = days.filter((one) => one.confirmedAt).length;
  return (
    <div className="border-[#7bc043]/40 flex flex-wrap items-center justify-between gap-2 border-b bg-[#f7fcf0] px-4 py-2 text-[12px]">
      <p className="text-ink-900">
        <span className="font-semibold">Rooming list with the hotel</span> — the day before each arrival, call them or go and check, then mark it on the rooms below.{" "}
        <span className="text-ink-500 font-light">
          {done} of {days.length} arrival {days.length === 1 ? "day" : "days"} confirmed.
        </span>
      </p>
      {missingTask && (
        <button type="button" disabled={tasks.isPending} onClick={() => tasks.mutate({ eventId, propertyId })} className="text-brand-700 hover:underline">
          Make the tasks for new arrival days
        </button>
      )}
      <FormError message={tasks.error ? friendlyError(tasks.error) : null} />
    </div>
  );
}

/**
 * On each hotel room's row (Ami, 2026-12-11: "the Called button can be in each row to avoid any
 * confusion"): whether its arrival day was confirmed with the hotel, or the buttons to say so. One
 * call covers every room arriving that day, so they all show it.
 */
function HotelCall({ eventId, propertyId, day, onChange }: { eventId: string; propertyId: string; day: Overview["confirmations"][number]["days"][number] | undefined; onChange: () => void }) {
  const confirm = api.inspection.confirmRoomingList.useMutation({ onSuccess: onChange });
  const today = dayKey(new Date());
  if (!day) return <span className="text-ink-400">—</span>;
  const others = day.rooms > 1 ? ` — for all ${day.rooms} rooms arriving ${formatDate(parseDay(day.day))}` : "";
  if (day.confirmedAt)
    return (
      <span className="text-[12px]">
        <span className="font-semibold text-[#0a7a47]" title={`Confirmed with the hotel${others}`}>
          ✓ {day.how === "VISIT" ? "Checked there" : "Called"} {formatDate(day.confirmedAt)}
          {day.confirmedBy ? ` · ${day.confirmedBy.name?.split(" ")[0] ?? day.confirmedBy.email}` : ""}
        </span>{" "}
        <button type="button" onClick={() => confirm.mutate({ eventId, propertyId, day: day.day, how: null })} className="text-ink-400 hover:underline">
          undo
        </button>
      </span>
    );
  const due = new Date(parseDay(day.day).getTime() - 864e5);
  return (
    <span className="flex flex-col gap-1 text-[12px]">
      <span className={day.day <= dayKey(new Date(Date.now() + 864e5)) && day.day >= today ? "font-medium text-[#c03654]" : "text-ink-500 font-light"}>
        By {formatDate(due)}
        {day.task ? ` · ${day.task.assignees.map((person) => person.name?.split(" ")[0]).join(", ") || "nobody yet"}` : ""}
      </span>
      <span className="flex flex-wrap gap-1.5">
        <button type="button" disabled={confirm.isPending} title={`It matches${others}`} onClick={() => confirm.mutate({ eventId, propertyId, day: day.day, how: "CALL" })} className="rounded-full border border-[#0a7a47]/40 px-2 py-0.5 font-medium text-[#0a7a47] hover:bg-[#e8f6ee]">
          📞 Called
        </button>
        <button type="button" disabled={confirm.isPending} title={`It matches${others}`} onClick={() => confirm.mutate({ eventId, propertyId, day: day.day, how: "VISIT" })} className="rounded-full border border-[#0a7a47]/40 px-2 py-0.5 font-medium text-[#0a7a47] hover:bg-[#e8f6ee]">
          🏨 Checked there
        </button>
      </span>
      <FormError message={confirm.error ? friendlyError(confirm.error) : null} />
    </span>
  );
}

/**
 * Who stays in a room (the owner 2026-11-29): the first arrival's guests and client — "no names
 * yet" until the rooming list has them — and, where the room is used in turns, the later stays on
 * a hover.
 */
function GuestsCell({ arrivals }: { arrivals: Apartment["arrivalClients"] }) {
  const first = arrivals[0];
  if (!first) return <span className="text-ink-400">—</span>;
  const later = arrivals.slice(1);
  const words = (one: (typeof arrivals)[number]) => `${one.guests.length ? one.guests.join(", ") : "No names yet"}${one.client ? ` (${one.client})` : ""}`;
  return (
    <span className="block max-w-xs" title={later.length ? arrivals.map((one) => `${formatDate(parseDay(one.day))}: ${words(one)}`).join("\n") : undefined}>
      <span className={`block truncate ${first.guests.length ? "text-ink-900" : "text-ink-400 font-light"}`}>{first.guests.length ? first.guests.join(", ") : "No names yet"}</span>
      <span className="text-ink-500 block truncate text-[11px] font-light">
        {first.client ?? "No client"}
        {later.length ? ` · +${later.length} later stay${later.length === 1 ? "" : "s"}` : ""}
      </span>
    </span>
  );
}

/** A room is at risk on its arrival day: not ready, and no inspection done or planned by then. */
const atRisk = (room: Apartment, arrival: string) =>
  room.readiness !== "READY" && !(room.inspection && (room.inspection.status !== "PLANNED" || (room.inspection.scheduledOn && dayKey(room.inspection.scheduledOn) <= arrival)));

/** The room's next arrival from today on — what the urgency counts down to; none left: null. */
const nextArrival = (room: Apartment, today: string) => [...room.arrivals].sort().find((day) => day >= today) ?? null;
const daysUntil = (day: string, today: string) => Math.round((parseDay(day).getTime() - parseDay(today).getTime()) / 864e5);
/** The last day of next week (weeks start on Monday): what "this week and next" reaches. */
const endOfNextWeek = (today: string) => dayKey(new Date(parseDay(today).getTime() + (13 - ((parseDay(today).getUTCDay() + 6) % 7)) * 864e5));

/** How close a check-in is, coloured once it is a week away and the room is not ready (Ami, 2026-12-11). */
function CountDown({ day, today, ready }: { day: string; today: string; ready: boolean }) {
  const days = daysUntil(day, today);
  const text = days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
  const tone = ready ? "text-ink-500 font-light" : days <= 3 ? "font-semibold text-[#c03654]" : days <= 7 ? "font-semibold text-[#b25e00]" : "text-ink-500 font-light";
  return <span className={`block text-[11px] ${tone}`}>{text}</span>;
}

const monthName = (year: number, month: number) => new Date(Date.UTC(year, month, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * The calendar (doc §6.10, the owner 2026-11-29: "Not all rooms will arrive on the same day … we
 * would do the inspections based on the arrival dates"): each day, the rooms whose guests arrive
 * and the inspections planned or done — red where a room arrives with no inspection done or
 * planned by then. A day opens its arrivals, to plan their inspections in one go.
 */
function CalendarView({ eventId }: { eventId: string }) {
  const overview = api.inspection.overview.useQuery({ eventId });
  const rooms = useMemo(() => overview.data?.apartments ?? [], [overview.data]);
  const today = dayKey(new Date());
  const arrivals = useMemo(() => {
    const map = new Map<string, Apartment[]>();
    for (const room of rooms) for (const day of room.arrivals) map.set(day, [...(map.get(day) ?? []), room]);
    return map;
  }, [rooms]);
  const departures = useMemo(() => {
    const map = new Map<string, number>();
    for (const room of rooms) for (const day of room.departures) map.set(day, (map.get(day) ?? 0) + 1);
    return map;
  }, [rooms]);
  const inspections = useMemo(() => {
    const map = new Map<string, Apartment[]>();
    for (const room of rooms) {
      const day = room.inspection?.finishedAt ? dayKey(room.inspection.finishedAt) : room.inspection?.scheduledOn ? dayKey(room.inspection.scheduledOn) : null;
      if (day) map.set(day, [...(map.get(day) ?? []), room]);
    }
    return map;
  }, [rooms]);
  const days = [...arrivals.keys()].sort();
  const start = days.find((day) => day >= today) ?? days[0] ?? today;
  const [month, setMonth] = useState<{ year: number; month: number } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [planning, setPlanning] = useState<{ slotIds: string[]; day?: string } | null>(null);
  if (overview.isLoading) return <p className="text-ink-500 text-sm font-light">Loading the calendar…</p>;
  const shown = month ?? { year: Number(start.slice(0, 4)), month: Number(start.slice(5, 7)) - 1 };
  const first = new Date(Date.UTC(shown.year, shown.month, 1));
  const lead = (first.getUTCDay() + 6) % 7; // weeks start on Monday
  const length = new Date(Date.UTC(shown.year, shown.month + 1, 0)).getUTCDate();
  const cells = [...Array<null>(lead).fill(null), ...Array.from({ length }, (_, index) => dayKey(new Date(Date.UTC(shown.year, shown.month, index + 1))))];
  while (cells.length % 7) cells.push(null);
  const move = (by: number) => setMonth({ year: new Date(Date.UTC(shown.year, shown.month + by, 1)).getUTCFullYear(), month: new Date(Date.UTC(shown.year, shown.month + by, 1)).getUTCMonth() });
  const unplanned = rooms.filter((room) => room.arrivals.some((day) => day >= today && atRisk(room, day)));

  return (
    <div className="space-y-4">
      {unplanned.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#fbd5dc]/60 px-4 py-3 text-[13px]">
          <span className="text-[#8f1d35]">
            <strong className="font-semibold">{unplanned.length}</strong> {unplanned.length === 1 ? "room has" : "rooms have"} guests arriving with no inspection planned before them.
          </span>
          <Button type="button" className="px-3 py-1 text-[12px]" onClick={() => setPlanning({ slotIds: unplanned.map((room) => room.slotId) })}>
            Plan them before each arrival
          </Button>
        </div>
      )}
      <div className="border-ink-200/60 rounded-xl border bg-white">
        <div className="border-ink-200/60 flex items-center justify-between border-b px-4 py-3">
          <button type="button" onClick={() => move(-1)} className="text-ink-600 hover:bg-ink-50 rounded-lg px-2 py-1 text-[13px]" aria-label="Month before">
            ←
          </button>
          <p className="text-ink-900 font-semibold">{monthName(shown.year, shown.month)}</p>
          <button type="button" onClick={() => move(1)} className="text-ink-600 hover:bg-ink-50 rounded-lg px-2 py-1 text-[13px]" aria-label="Month after">
            →
          </button>
        </div>
        <div className="text-ink-500 grid grid-cols-7 border-b border-ink-200/60 text-center text-[10px] tracking-wider uppercase">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((name) => (
            <div key={name} className="py-1.5">
              {name}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {cells.map((day, index) => {
            if (!day) return <div key={`blank-${index}`} className="border-ink-200/40 bg-ink-50/40 min-h-20 border-r border-b" />;
            const arriving = arrivals.get(day) ?? [];
            // Inspections that day of rooms not arriving that day — the arrivals carry their own.
            const inspecting = (inspections.get(day) ?? []).filter((room) => !arriving.includes(room));
            const risky = arriving.filter((room) => atRisk(room, day)).length;
            const ready = arriving.filter((room) => room.readiness === "READY").length;
            // One colour for the day's arrivals (the owner 2026-11-29): green all ready, red any with no
            // inspection by then, amber on the way (inspected, defects open, or planned).
            const tone = risky ? "bg-[#fbd5dc] text-[#8f1d35]" : ready === arriving.length ? "bg-[#d9f99d] text-[#2f4a00]" : "bg-[#fde3c4] text-[#8a4b00]";
            const byClient = [
              ...arriving
                .reduce((map, room) => {
                  const client = room.arrivalClients.find((one) => one.day === day)?.client ?? "No client";
                  return map.set(client, (map.get(client) ?? 0) + 1);
                }, new Map<string, number>())
                .entries(),
            ].sort((a, b) => b[1] - a[1]);
            const active = picked === day;
            const column = index % 7;
            return (
              <button
                key={day}
                type="button"
                onClick={() => setPicked(active ? null : day)}
                className={`group border-ink-200/40 relative min-h-20 border-r border-b p-1.5 text-left align-top transition-colors sm:min-h-24 ${active ? "bg-brand-50" : "hover:bg-ink-50/60"}`}
              >
                <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[12px] ${day === today ? "bg-brand-500 font-semibold text-white" : "text-ink-700"}`}>{Number(day.slice(8))}</span>
                <span className="mt-0.5 block space-y-0.5">
                  {byClient.slice(0, 3).map(([client, rooms]) => (
                    <span key={client} className={`block truncate rounded px-1 py-0.5 text-[10px] font-semibold sm:text-[11px] ${tone}`}>
                      {client} · {rooms}
                    </span>
                  ))}
                  {byClient.length > 3 && <span className={`block truncate rounded px-1 py-0.5 text-[10px] sm:text-[11px] ${tone}`}>+{byClient.length - 3} more</span>}
                  {inspecting.length > 0 && (
                    <span className="bg-ink-100 text-ink-700 block truncate rounded px-1 py-0.5 text-[10px] font-medium sm:text-[11px]">
                      {inspecting.length} to inspect
                    </span>
                  )}
                  {(departures.get(day) ?? 0) > 0 && (
                    <span className="block truncate rounded bg-[#efe9ff] px-1 py-0.5 text-[10px] font-medium text-[#5b3fd0] sm:text-[11px]">
                      ↗ {departures.get(day)} {departures.get(day) === 1 ? "leaves" : "leave"}
                    </span>
                  )}
                </span>
                {arriving.length > 0 && <ArrivalsHover day={day} rooms={arriving} align={column >= 4 ? "right" : "left"} />}
              </button>
            );
          })}
        </div>
      </div>
      <p className="text-ink-500 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
        <span>Each day: whose guests arrive, and how many rooms —</span>
        <span>
          <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#d9f99d] align-middle" /> all ready for check-in
        </span>
        <span>
          <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#fde3c4] align-middle" /> on the way: inspection planned, or defects to fix
        </span>
        <span>
          <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#fbd5dc] align-middle" /> no inspection planned by then
        </span>
        <span>
          <span className="bg-ink-100 mr-1 inline-block h-2.5 w-2.5 rounded-sm align-middle" /> inspections of rooms arriving later
        </span>
        <span>
          <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#efe9ff] align-middle" /> rooms whose guests leave — check-out
        </span>
      </p>
      {picked && <DayPanel eventId={eventId} day={picked} arriving={arrivals.get(picked) ?? []} inspecting={inspections.get(picked) ?? []} onPlan={(slotIds) => setPlanning({ slotIds, day: undefined })} onPlanOn={(slotIds) => setPlanning({ slotIds, day: picked })} />}
      {planning && (
        <PlanPopup
          eventId={eventId}
          slotIds={planning.slotIds}
          day={planning.day}
          onClose={() => setPlanning(null)}
          onDone={() => {
            setPlanning(null);
            void overview.refetch();
          }}
        />
      )}
    </div>
  );
}

/** Pointing at a day: every room arriving, whose guests, who they are, and where the room stands. */
function ArrivalsHover({ day, rooms, align }: { day: string; rooms: Apartment[]; align: "left" | "right" }) {
  const sorted = [...rooms].sort((a, b) => a.property.localeCompare(b.property) || compareUnits(a, b));
  return (
    <span
      className={`border-ink-200 pointer-events-none absolute top-full z-30 mt-1 hidden w-72 rounded-xl border bg-white p-3 text-left shadow-[0_8px_24px_rgba(0,0,0,0.12)] group-hover:md:block ${align === "right" ? "right-0" : "left-0"}`}
    >
      <span className="text-ink-900 block text-[12px] font-semibold">
        {rooms.length} {rooms.length === 1 ? "room arrives" : "rooms arrive"} · {new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}
      </span>
      <span className="mt-1.5 block max-h-72 space-y-1.5 overflow-hidden">
        {sorted.slice(0, 12).map((room) => {
          const arrival = room.arrivalClients.find((one) => one.day === day);
          return (
            <span key={room.slotId} className="border-ink-100 block border-t pt-1.5 first:border-t-0 first:pt-0">
              <span className="text-ink-900 block text-[12px] font-medium">
                {unitLabel(room)} <span className="text-ink-500 font-light">· {room.property}</span>
              </span>
              <span className="text-ink-700 block text-[11px]">
                {arrival?.client ?? "No client"}
                {arrival?.guests.length ? ` · ${arrival.guests.join(", ")}` : " · no names yet"}
              </span>
              <span className="text-ink-500 block text-[11px] font-light">
                {readinessLabels[room.readiness]}
                {room.inspection?.status === "DONE" ? "" : room.inspection?.scheduledOn ? ` · inspection ${formatDate(room.inspection.scheduledOn)}` : ""}
                {room.openDefects ? ` · ${room.openDefects} open defect${room.openDefects === 1 ? "" : "s"}` : ""}
              </span>
            </span>
          );
        })}
        {sorted.length > 12 && <span className="text-ink-500 block text-[11px]">+{sorted.length - 12} more — click the day</span>}
      </span>
    </span>
  );
}

/** One day on the calendar: who arrives, where each room stands, and the inspections that day. */
function DayPanel({ eventId, day, arriving, inspecting, onPlan, onPlanOn }: { eventId: string; day: string; arriving: Apartment[]; inspecting: Apartment[]; onPlan: (slotIds: string[]) => void; onPlanOn: (slotIds: string[]) => void }) {
  const unplanned = arriving.filter((room) => atRisk(room, day));
  const byProperty = (rows: Apartment[]) => [...new Map(rows.map((row) => [row.propertyId, { name: row.property, rows: rows.filter((one) => one.propertyId === row.propertyId).sort(compareUnits) }])).values()];
  const label = new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="border-ink-200/60 rounded-xl border bg-white">
        <div className="border-ink-200/60 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <div>
            <p className="text-ink-900 font-semibold">Arriving {label}</p>
            <p className="text-ink-500 text-[12px] font-light">{arriving.length ? `${arriving.length} ${arriving.length === 1 ? "room" : "rooms"}${unplanned.length ? `, ${unplanned.length} with no inspection planned by then` : ""}` : "Nobody arrives this day."}</p>
            {/* Straight to that day's check-in, rather than clicking day by day there (Ami, 2026-12-11). */}
            {arriving.length > 0 && (
              <Link href={`/events/${eventId}/operations/check-in?day=${day}`} className="text-brand-700 text-[12px] font-medium hover:underline">
                Check-in this day →
              </Link>
            )}
          </div>
          {unplanned.length > 0 && (
            <Button type="button" className="px-3 py-1 text-[12px]" onClick={() => onPlan(unplanned.map((room) => room.slotId))}>
              Plan {unplanned.length === 1 ? "it" : `these ${unplanned.length}`}
            </Button>
          )}
        </div>
        <DayRooms groups={byProperty(arriving)} risky={(room) => atRisk(room, day)} day={day} />
      </div>
      <div className="border-ink-200/60 rounded-xl border bg-white">
        <div className="border-ink-200/60 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <div>
            <p className="text-ink-900 font-semibold">Inspections {label}</p>
            <p className="text-ink-500 text-[12px] font-light">{inspecting.length ? `${inspecting.length} planned or done` : "None this day."}</p>
          </div>
          {unplanned.length > 0 && (
            <Button type="button" variant="secondary" className="px-3 py-1 text-[12px]" onClick={() => onPlanOn(unplanned.map((room) => room.slotId))}>
              Inspect them on this day
            </Button>
          )}
        </div>
        <DayRooms groups={byProperty(inspecting)} />
      </div>
    </div>
  );
}

function DayRooms({ groups, risky, day }: { groups: { name: string; rows: Apartment[] }[]; risky?: (room: Apartment) => boolean; day?: string }) {
  if (!groups.length) return null;
  return (
    <div className="divide-ink-200/40 divide-y">
      {groups.map((group) => (
        <div key={group.name} className="px-4 py-2.5">
          <p className="text-ink-900 text-[13px] font-semibold">{group.name}</p>
          <ul className="mt-1 space-y-1">
            {group.rows.map((room) => (
              <li key={room.slotId} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
                <span className={`font-medium ${risky?.(room) ? "text-[#c03654]" : "text-ink-900"}`}>{unitLabel(room)}</span>
                <span className="text-ink-500 font-light">· {room.roomType}</span>
                {day && <span className="text-ink-700">· {room.arrivalClients.find((one) => one.day === day)?.client ?? "No client"}</span>}
                <ReadinessBadge readiness={room.readiness} />
                {room.inspection && (
                  <Link href={`/inspections/${room.inspection.id}`} className="text-brand-700 hover:underline">
                    {room.inspection.status === "DONE" ? "inspected" : room.inspection.scheduledOn ? `inspect ${formatDate(room.inspection.scheduledOn)}` : "planned"}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

type DefectFilter = "all" | "stopping" | "no-task" | "to-check";

/** The defects at the event, filtered by property, how serious and where they stand (doc §6.10). */
function DefectsView({ eventId }: { eventId: string }) {
  const overview = api.inspection.overview.useQuery({ eventId });
  const [propertyId, setPropertyId] = useState("");
  const [filter, setFilter] = useState<DefectFilter>("all");
  const [search, setSearch] = useState("");
  const inbox = overview.data?.inbox ?? [];
  const properties = [...new Map(inbox.map((defect) => [defect.propertyId, defect.slot.category.property.name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const matches: Record<DefectFilter, (defect: InboxDefect) => boolean> = {
    all: () => true,
    stopping: (defect) => defect.status === "OPEN" && (defect.severity === "BEFORE_CHECK_IN" || defect.severity === "NOT_SURE"),
    "no-task": (defect) => defect.status === "OPEN" && !defect.task,
    "to-check": (defect) => defect.status === "FIXED",
  };
  const words = search.trim().toLowerCase();
  const shown = inbox.filter((defect) => (!propertyId || defect.propertyId === propertyId) && matches[filter](defect) && (!words || `${defect.headline} ${defect.unit} ${defect.area ?? ""}`.toLowerCase().includes(words)));
  if (overview.isLoading) return <p className="text-ink-500 text-sm font-light">Loading the defects…</p>;
  // What the inspectors suggest for the checklists waits here too, above the defects.
  const suggestions = overview.data?.suggestions.length ? <SuggestionInbox eventId={eventId} suggestions={overview.data.suggestions} canApprove={overview.data.canApprove} /> : null;
  if (!inbox.length)
    return (
      <div className="space-y-4">
        {suggestions}
        <Empty title="No defects to deal with" text="Defects found on an inspection show here until they are fixed and checked — those just documented stay on the inspection and in the report." />
      </div>
    );
  return (
    <div className="space-y-4">
      {suggestions}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ["all", "All"],
            ["stopping", "Stop a check-in"],
            ["no-task", "No task yet"],
            ["to-check", "Fixed, to check"],
          ] as [DefectFilter, string][]
        ).map(([value, label]) => {
          const count = inbox.filter((defect) => (!propertyId || defect.propertyId === propertyId) && matches[value](defect)).length;
          return (
            <button
              key={value}
              type="button"
              onClick={() => setFilter(value)}
              className={`rounded-full border px-3 py-1 text-[12px] ${filter === value ? "border-brand-500 bg-brand-50 text-brand-800" : "border-ink-200 text-ink-700 hover:border-brand-300 bg-white"}`}
            >
              {label} <span className="ml-0.5 font-semibold">{count}</span>
            </button>
          );
        })}
        {properties.length > 1 && (
          <Select className="w-auto py-1 text-[12px]" value={propertyId} onChange={(e) => setPropertyId(e.target.value)}>
            <option value="">Every property</option>
            {properties.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        )}
        <Input className="w-48 py-1 text-[12px]" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search — fridge, 102…" />
      </div>
      {shown.length ? <DefectInbox eventId={eventId} inbox={shown} rooms={overview.data?.apartments ?? []} /> : <Empty title="Nothing matches" text="Try another filter." />}
    </div>
  );
}

export function OperationsBoard({ eventId }: { eventId: string }) {
  const overview = api.inspection.overview.useQuery({ eventId });
  const [chosen, setChosen] = useState<string[]>([]);
  const [planning, setPlanning] = useState<string[] | null>(null);
  const [checklistFor, setChecklistFor] = useState<{ categoryId: string; label: string } | null>(null);
  const [propertyChecklistFor, setPropertyChecklistFor] = useState<{ propertyId: string; name: string } | null>(null);
  const [filter, setFilter] = useState<Readiness | null>(null);
  // Only the check-ins of this week and next, at first (Ami, 2026-12-11: "we only call nearer the time").
  const [when, setWhen] = useState<"soon" | "all">("soon");
  const today = dayKey(new Date());
  // Properties folded away, remembered on this device per event (the owner 2026-11-29).
  const foldKey = `operations-folded:${eventId}`;
  const [collapsed, setCollapsed] = useState<string[]>([]);
  useEffect(() => {
    try {
      setCollapsed(JSON.parse(localStorage.getItem(foldKey) ?? "[]") as string[]);
    } catch {
      // No storage here — everything starts open.
    }
  }, [foldKey]);
  const fold = (propertyId: string) =>
    setCollapsed((current) => {
      const next = current.includes(propertyId) ? current.filter((id) => id !== propertyId) : [...current, propertyId];
      try {
        localStorage.setItem(foldKey, JSON.stringify(next));
      } catch {
        // Not remembered — fine.
      }
      return next;
    });

  const allRooms = useMemo(() => overview.data?.apartments ?? [], [overview.data]);
  const horizon = endOfNextWeek(today);
  // The first check-in on top (Ami, 2026-12-11): by the next arrival, then the building's order.
  const apartments = useMemo(
    () =>
      allRooms
        .filter((room) => when === "all" || (nextArrival(room, today) ?? "9999") <= horizon)
        .sort((a, b) => (nextArrival(a, today) ?? a.arrivals[0] ?? "9999").localeCompare(nextArrival(b, today) ?? b.arrivals[0] ?? "9999") || compareUnits(a, b)),
    [allRooms, when, today, horizon],
  );
  const comingNext = allRooms.map((room) => nextArrival(room, today)).filter((day): day is string => !!day && day > horizon).sort()[0] ?? null;
  const notInspected = overview.data?.notInspected ?? [];
  const setInspected = api.inspection.setInspected.useMutation({ onSuccess: () => void overview.refetch() });
  const router = useRouter();
  const me = api.user.me.useQuery();
  const plan = api.inspection.plan.useMutation();
  const start = api.inspection.start.useMutation();
  const [starting, setStarting] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  /** Start walking a room now, from here: planned today for me if it was not, its task In progress, then on to the inspection. */
  const startNow = async (row: Apartment) => {
    setStarting(row.slotId);
    setStartError(null);
    try {
      let id = row.inspection && row.inspection.status !== "DONE" ? row.inspection.id : null;
      if (!id) id = (await plan.mutateAsync({ eventId, slotIds: [row.slotId], scheduledOn: dayKey(new Date()), inspectorId: me.data?.id ?? null })).inspectionIds[0] ?? null;
      if (!id) throw new Error("The inspection could not be made");
      if (row.inspection?.status !== "IN_PROGRESS") await start.mutateAsync({ id });
      router.push(`/inspections/${id}`);
    } catch (error) {
      setStartError(friendlyError(error as Parameters<typeof friendlyError>[0]));
      setStarting(null);
    }
  };
  const counts = useMemo(() => {
    const map = new Map<Readiness, number>();
    for (const apartment of apartments) map.set(apartment.readiness, (map.get(apartment.readiness) ?? 0) + 1);
    return map;
  }, [apartments]);
  const shown = filter ? apartments.filter((apartment) => apartment.readiness === filter) : apartments;
  const byProperty = useMemo(() => {
    const groups = new Map<string, { id: string; name: string; isApartment: boolean; inspected: boolean; rows: Apartment[] }>();
    for (const apartment of shown) {
      const group = groups.get(apartment.propertyId) ?? { id: apartment.propertyId, name: apartment.property, isApartment: apartment.isApartment, inspected: apartment.inspected, rows: [] };
      group.rows.push(apartment);
      groups.set(apartment.propertyId, group);
    }
    return [...groups.values()];
  }, [shown]);

  if (overview.isLoading) return <p className="text-ink-500 text-sm font-light">Loading the rooms…</p>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-ink-900 text-lg font-semibold">Rooms to get ready</h2>
          <p className="text-ink-500 max-w-2xl text-[13px] font-light">
            Every room we hold at this event, hotels and apartments. Plan the inspections before each arrival, walk them on your phone, fix what they find — until each room is <strong className="font-medium">Ready for check-in</strong>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/checklists" className="text-brand-700 text-[13px] hover:underline">
            Standard checklists →
          </Link>
        </div>
      </div>
      <FormError message={setInspected.error ? friendlyError(setInspected.error) : startError} />

      {allRooms.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="border-ink-200 inline-flex overflow-hidden rounded-full border bg-white text-[12px]">
            {(
              [
                ["soon", "Check-in this week & next"],
                ["all", "All dates"],
              ] as const
            ).map(([value, label]) => (
              <button key={value} type="button" onClick={() => setWhen(value)} className={`px-3 py-1 ${when === value ? "bg-brand-50 text-brand-800 font-medium" : "text-ink-600 hover:bg-ink-50"}`}>
                {label}
              </button>
            ))}
          </span>
          {(["NOT_PLANNED", "PLANNED", "IN_PROGRESS", "TO_FIX", "TO_CHECK", "READY"] as Readiness[]).map((readiness) => {
            const count = counts.get(readiness) ?? 0;
            if (!count) return null;
            const on = filter === readiness;
            return (
              <button
                key={readiness}
                type="button"
                onClick={() => setFilter(on ? null : readiness)}
                className={`rounded-full border px-3 py-1 text-[12px] ${on ? "border-brand-500 bg-brand-50 text-brand-800" : "border-ink-200 text-ink-700 bg-white hover:border-brand-300"}`}
              >
                {readinessLabels[readiness]} <span className="ml-1 font-semibold">{count}</span>
              </button>
            );
          })}
          {filter && (
            <button type="button" onClick={() => setFilter(null)} className="text-ink-500 text-[12px] hover:underline">
              Show all
            </button>
          )}
        </div>
      )}

      <NeedsYou eventId={eventId} overview={overview.data} />

      {apartments.length === 0 ? (
        <div className="border-ink-200/60 rounded-xl border bg-white p-6 text-[13px] font-light">
          {allRooms.length ? (
            <>
              <p className="text-ink-900 font-medium">No check-ins this week or next.</p>
              <p className="text-ink-500 mt-1">
                {comingNext ? `The next is on ${formatDate(parseDay(comingNext))}. ` : ""}
                <button type="button" onClick={() => setWhen("all")} className="text-brand-700 font-medium hover:underline">
                  Show all dates
                </button>
              </p>
            </>
          ) : (
            <>
              <p className="text-ink-900 font-medium">Nothing to inspect here yet.</p>
              <p className="text-ink-500 mt-1">A room shows once we have bought nights at a property on this event, or sold them to a client.</p>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" disabled={!chosen.length} onClick={() => setPlanning(chosen)}>
              Plan inspection{chosen.length > 1 ? `s (${chosen.length})` : ""}
            </Button>
            <span className="text-ink-500 text-[12px] font-light">{chosen.length ? `${chosen.length} chosen` : "Tick rooms to plan their inspection together."}</span>
            {byProperty.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  const all = byProperty.every((group) => collapsed.includes(group.id));
                  const next = all ? [] : byProperty.map((group) => group.id);
                  setCollapsed(next);
                  try {
                    localStorage.setItem(foldKey, JSON.stringify(next));
                  } catch {
                    // Not remembered — fine.
                  }
                }}
                className="text-brand-700 ml-auto text-[12px] hover:underline"
              >
                {byProperty.every((group) => collapsed.includes(group.id)) ? "Show every property" : "Fold every property"}
              </button>
            )}
          </div>
          {byProperty.map((group) => {
            const roomTypes = [...new Map(group.rows.map((row) => [row.categoryId, row.roomType])).entries()];
            const allChosen = group.rows.every((row) => chosen.includes(row.slotId));
            const folded = collapsed.includes(group.id);
            const ready = group.rows.filter((row) => row.readiness === "READY").length;
            const defects = group.rows.reduce((n, row) => n + row.openDefects, 0);
            return (
              <div key={group.id} className={`overflow-hidden rounded-xl border bg-white ${group.inspected ? "border-ink-200/60" : "border-[#7bc043]/60"}`}>
                <div className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 ${group.inspected ? "border-ink-200/60" : "border-[#7bc043]/40 bg-[#f1f9e6]"} ${folded ? "" : "border-b"}`}>
                  <label className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => fold(group.id)}
                      aria-expanded={!folded}
                      aria-label={folded ? `Show ${group.name}` : `Fold ${group.name} away`}
                      className="text-ink-500 hover:bg-ink-50 hover:text-ink-900 -ml-1 flex h-7 w-7 items-center justify-center rounded-lg"
                    >
                      <span className={`inline-block text-[12px] transition-transform ${folded ? "" : "rotate-90"}`}>▶</span>
                    </button>
                    <input
                      type="checkbox"
                      checked={allChosen}
                      onChange={() => setChosen(allChosen ? chosen.filter((id) => !group.rows.some((row) => row.slotId === id)) : [...new Set([...chosen, ...group.rows.map((row) => row.slotId)])])}
                      className="accent-brand-500"
                    />
                    <Link href={`/properties/${group.id}`} className="text-ink-900 font-semibold hover:underline">
                      {group.name}
                    </Link>
                    {!group.inspected && <span className="rounded-full bg-[#7bc043] px-2 py-0.5 text-[11px] font-bold text-white">✓ No inspections needed</span>}
                    <span className="text-ink-500 text-[12px] font-light">
                      · {group.rows.length} {group.rows.length === 1 ? (group.isApartment ? "apartment" : "room") : group.isApartment ? "apartments" : "rooms"} · {ready} ready
                      {defects ? <span className="font-medium text-[#c03654]"> · {defects} open defect{defects === 1 ? "" : "s"}</span> : null}
                    </span>
                  </label>
                  <span className="flex flex-wrap gap-x-3 gap-y-1 text-[12px]">
                    <Link href={`/events/${eventId}/operations/reports/${group.id}`} className="text-brand-700 font-medium hover:underline">
                      Report
                    </Link>
                    <button type="button" onClick={() => setPropertyChecklistFor({ propertyId: group.id, name: group.name })} className="text-brand-700 font-medium hover:underline">
                      Property checklist
                    </button>
                    {roomTypes.map(([categoryId, name]) => (
                      <button key={categoryId} type="button" onClick={() => setChecklistFor({ categoryId, label: `${group.name} · ${name}` })} className="text-brand-700 hover:underline">
                        {name} checklist
                      </button>
                    ))}
                    {group.inspected ? (
                      <button
                        type="button"
                        disabled={setInspected.isPending}
                        onClick={() => {
                          if (window.confirm(`No inspections needed at ${group.name} for this event? Its rooms count as ready, and whoever looks after it gets a task the day before each arrival to confirm the rooming list with the hotel.`))
                            setInspected.mutate({ eventId, propertyId: group.id, on: false });
                        }}
                        className="text-ink-500 hover:text-ink-800 hover:underline"
                      >
                        No inspections needed
                      </button>
                    ) : (
                      <button type="button" disabled={setInspected.isPending} onClick={() => setInspected.mutate({ eventId, propertyId: group.id, on: true })} className="text-ink-500 hover:text-ink-800 hover:underline">
                        Inspect after all
                      </button>
                    )}
                  </span>
                </div>
                {!group.inspected && <ConfirmWithHotel eventId={eventId} propertyId={group.id} days={overview.data?.confirmations.find((one) => one.propertyId === group.id)?.days ?? []} onChange={() => void overview.refetch()} />}
                {!collapsed.includes(group.id) && (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-[13px]">
                    <thead>
                      <tr className="text-ink-500 border-ink-200/60 border-b text-[10px] tracking-wider uppercase">
                        <th className="w-8 px-4 py-2" />
                        <th className="px-2 py-2 font-medium">{group.isApartment ? "Apartment" : "Room"}</th>
                        <th className="px-2 py-2 font-medium">Next check-in</th>
                        <th className="px-2 py-2 font-medium">Guests</th>
                        <th className="px-2 py-2 font-medium">{group.inspected ? "Inspection" : "Hotel confirmed"}</th>
                        <th className="px-2 py-2 font-medium">Defects</th>
                        <th className="px-2 py-2 font-medium">Stands</th>
                        <th className="px-4 py-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-ink-200/40 divide-y">
                      {group.rows.map((row) => {
                        const next = nextArrival(row, today);
                        return (
                        <tr key={row.slotId} className={row.blocking ? "bg-[#fdf0f2]" : row.openDefects ? "bg-[#fff8ec]" : ""}>
                          <td className="px-4 py-2.5">
                            <input
                              type="checkbox"
                              disabled={!row.inspected}
                              checked={chosen.includes(row.slotId)}
                              onChange={() => setChosen(chosen.includes(row.slotId) ? chosen.filter((id) => id !== row.slotId) : [...chosen, row.slotId])}
                              className="accent-brand-500"
                              aria-label={`Choose ${unitLabel(row)}`}
                            />
                          </td>
                          <td className="px-2 py-2.5">
                            <span className="text-ink-900 font-medium">{unitLabel(row)}</span> <span className="text-ink-500 font-light">· {row.roomType}</span>
                          </td>
                          <td className="text-ink-700 px-2 py-2.5 font-light whitespace-nowrap">
                            {next ? (
                              <>
                                {formatDate(parseDay(next))}
                                <CountDown day={next} today={today} ready={row.readiness === "READY"} />
                              </>
                            ) : row.firstCheckIn ? (
                              <span className="text-ink-400">{formatDate(row.firstCheckIn)} · arrived</span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="px-2 py-2.5">
                            <GuestsCell arrivals={row.arrivalClients} />
                          </td>
                          <td className="text-ink-700 px-2 py-2.5 font-light">
                            {!row.inspected ? (
                              <HotelCall
                                eventId={eventId}
                                propertyId={row.propertyId}
                                day={overview.data?.confirmations.find((one) => one.propertyId === row.propertyId)?.days.find((one) => one.day === (next ?? row.arrivals[0]))}
                                onChange={() => void overview.refetch()}
                              />
                            ) : row.inspection
                              ? [inspectionStatusLabels[row.inspection.status], row.inspection.scheduledOn ? formatDate(row.inspection.scheduledOn) : null, row.inspection.inspector?.name?.split(" ")[0]].filter(Boolean).join(" · ")
                              : "—"}
                          </td>
                          <td className="px-2 py-2.5">
                            {/* Which room has a problem, at a glance (Ami, 2026-12-11). */}
                            {row.openDefects ? (
                              <Link href={`/events/${eventId}/operations/defects`} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-semibold whitespace-nowrap hover:underline ${row.blocking ? "bg-[#fbd5dc] text-[#8f1d35]" : "bg-[#fde3c4] text-[#8a4b00]"}`}>
                                ⚠ {row.openDefects} open{row.blocking ? ` · ${row.blocking} stop${row.blocking === 1 ? "s" : ""} check-in` : ""}
                              </Link>
                            ) : (
                              <span className="text-ink-400">—</span>
                            )}
                          </td>
                          <td className="px-2 py-2.5">
                            <ReadinessBadge readiness={row.readiness} />
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            {!row.inspected ? null : row.inspection?.status === "IN_PROGRESS" ? (
                              <Link href={`/inspections/${row.inspection.id}`} className="text-brand-700 font-medium hover:underline">
                                Carry on →
                              </Link>
                            ) : row.inspection?.status === "PLANNED" ? (
                              <button type="button" disabled={!!starting} onClick={() => void startNow(row)} className="text-brand-700 font-medium hover:underline">
                                {starting === row.slotId ? "Starting…" : "Start →"}
                              </button>
                            ) : row.inspection ? (
                              <Link href={`/inspections/${row.inspection.id}`} className="text-brand-700 hover:underline">
                                Open
                              </Link>
                            ) : (
                              <span className="inline-flex gap-3">
                                <button type="button" onClick={() => setPlanning([row.slotId])} className="text-brand-700 hover:underline">
                                  Plan
                                </button>
                                <button type="button" disabled={!!starting} onClick={() => void startNow(row)} className="text-brand-700 font-medium hover:underline">
                                  {starting === row.slotId ? "Starting…" : "Start now →"}
                                </button>
                              </span>
                            )}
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
          })}
        </div>
      )}

      {planning && (
        <PlanPopup
          eventId={eventId}
          slotIds={planning}
          onClose={() => setPlanning(null)}
          onDone={() => {
            setPlanning(null);
            setChosen([]);
            void overview.refetch();
          }}
        />
      )}
      {propertyChecklistFor && <PropertyChecklist propertyId={propertyChecklistFor.propertyId} name={propertyChecklistFor.name} onClose={() => setPropertyChecklistFor(null)} />}
      {checklistFor && <RoomTypeChecklist categoryId={checklistFor.categoryId} label={checklistFor.label} onClose={() => setChecklistFor(null)} />}
    </div>
  );
}

function PlanPopup({ eventId, slotIds, onClose, onDone, day: presetDay }: { eventId: string; slotIds: string[]; onClose: () => void; onDone: () => void; day?: string }) {
  const team = api.user.list.useQuery();
  const me = api.user.me.useQuery();
  // By arrival is the usual way: each room a week before its own first guests (the owner 2026-11-29).
  const [mode, setMode] = useState<"arrival" | "day">(presetDay ? "day" : "arrival");
  const [daysBefore, setDaysBefore] = useState(7);
  const [day, setDay] = useState(presetDay ?? dayKey(new Date()));
  const [inspectorId, setInspectorId] = useState<string>("");
  const plan = api.inspection.plan.useMutation({ onSuccess: onDone });
  const chosenInspector = inspectorId || me.data?.id || "";
  // Each room's own day, shown before planning (Ami, 2026-12-11: "the timing depends on each
  // check-in date or property"): its first arrival, less the days before — never before today.
  const overview = api.inspection.overview.useQuery({ eventId });
  const today = dayKey(new Date());
  const rooms = (overview.data?.apartments ?? []).filter((room) => slotIds.includes(room.slotId)).sort((a, b) => (a.arrivals[0] ?? "9999").localeCompare(b.arrivals[0] ?? "9999") || a.property.localeCompare(b.property) || compareUnits(a, b));
  const inspectOn = (room: Apartment) => {
    const arrival = room.arrivals[0];
    const day = arrival ? dayKey(new Date(parseDay(arrival).getTime() - daysBefore * 864e5)) : today;
    return day < today ? today : day;
  };
  return (
    <Popup size="medium" title={slotIds.length > 1 ? `Plan ${slotIds.length} inspections` : "Plan the inspection"} subtitle="The inspector gets a task on the board for each day." onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          plan.mutate(mode === "arrival" ? { eventId, slotIds, daysBeforeArrival: daysBefore, inspectorId: chosenInspector || null } : { eventId, slotIds, scheduledOn: day, inspectorId: chosenInspector || null });
        }}
      >
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["arrival", "Before each arrival"],
              ["day", "All on one day"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setMode(value)}
              className={`rounded-full border px-4 py-1.5 text-[13px] ${mode === value ? "border-brand-500 bg-brand-50 text-brand-800 font-medium" : "border-ink-200 text-ink-700"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {mode === "arrival" ? (
            <Field label="Days before the first guests arrive" hint="Each room on its own day, from its rooming list — never before today.">
              <Input type="number" min={0} max={90} value={daysBefore} onChange={(e) => setDaysBefore(Math.max(0, Math.min(90, Math.round(Number(e.target.value) || 0))))} />
            </Field>
          ) : (
            <Field label="Day" hint="As early as possible — a week before check-in at best.">
              <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
            </Field>
          )}
          <Field label="Who goes">
            <Select value={chosenInspector} onChange={(e) => setInspectorId(e.target.value)}>
              <option value="">Nobody yet</option>
              {(team.data ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name ?? person.email}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {mode === "arrival" && rooms.length > 0 && (
          <div className="border-ink-200/60 max-h-64 overflow-y-auto rounded-xl border">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="text-ink-500 border-ink-200/60 bg-ink-50/60 border-b text-[10px] tracking-wider uppercase">
                  <th className="px-3 py-1.5 font-medium">Room</th>
                  <th className="px-3 py-1.5 font-medium">Check-in</th>
                  <th className="px-3 py-1.5 font-medium">Inspected on</th>
                </tr>
              </thead>
              <tbody className="divide-ink-200/40 divide-y">
                {rooms.map((room) => (
                  <tr key={room.slotId}>
                    <td className="px-3 py-1.5">
                      <span className="text-ink-900 font-medium">{room.property}</span> <span className="text-ink-500 font-light">· {unitLabel(room)}</span>
                    </td>
                    <td className="text-ink-700 px-3 py-1.5 font-light">{room.arrivals[0] ? formatDate(parseDay(room.arrivals[0])) : "—"}</td>
                    <td className="text-ink-900 px-3 py-1.5 font-medium">{formatDate(parseDay(inspectOn(room)))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <FormError message={plan.error ? friendlyError(plan.error) : null} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={plan.isPending}>
            {plan.isPending ? "Planning…" : "Plan"}
          </Button>
        </div>
      </form>
    </Popup>
  );
}

/** A room type's checklist — the standard one until adjusted for what this apartment has. */
function RoomTypeChecklist({ categoryId, label, onClose }: { categoryId: string; label: string; onClose: () => void }) {
  const current = api.inspection.roomTypeChecklist.useQuery({ categoryId });
  const templates = api.inspection.templates.useQuery();
  const [draft, setDraft] = useState<ChecklistSection[] | null>(null);
  const utils = api.useUtils();
  const save = api.inspection.setRoomTypeChecklist.useMutation({
    onSuccess: () => {
      void utils.inspection.roomTypeChecklist.invalidate({ categoryId });
      onClose();
    },
  });
  const sections = draft ?? current.data?.sections ?? [];
  return (
    <Popup
      title={`${label} — checklist`}
      subtitle={
        current.data?.own
          ? "Adjusted for this room type. Inspections already planned keep the checklist they were planned with."
          : `Using ${current.data?.from === "property" ? "the property's checklist" : "the standard checklist"}. Change anything to adjust it for this room type only.`
      }
      onClose={onClose}
    >
      {current.isLoading ? (
        <p className="text-ink-500 text-sm font-light">Loading…</p>
      ) : (
        <div className="space-y-4">
          {(templates.data?.length ?? 0) > 1 && (
            <label className="flex flex-wrap items-center gap-2 text-[13px]">
              <span className="text-ink-700">Start again from</span>
              <Select
                className="w-auto"
                value=""
                onChange={(e) => {
                  const template = templates.data?.find((one) => one.id === e.target.value);
                  if (template) setDraft(template.sections as ChecklistSection[]);
                }}
              >
                <option value="">a standard checklist…</option>
                {templates.data?.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <ChecklistEditor sections={sections} onChange={setDraft} />
          <FormError message={save.error ? friendlyError(save.error) : null} />
          <div className="bg-ink-50/95 sticky bottom-0 flex flex-wrap justify-end gap-2 py-3">
            {current.data?.own && (
              <Button type="button" variant="ghost" onClick={() => save.mutate({ categoryId, sections: null })}>
                Back to the standard checklist
              </Button>
            )}
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" disabled={!draft || save.isPending} onClick={() => draft && save.mutate({ categoryId, sections: cleanChecklist(draft) })}>
              {save.isPending ? "Saving…" : "Save for this room type"}
            </Button>
          </div>
        </div>
      )}
    </Popup>
  );
}

/**
 * A property's own checklist (doc §6.10): each property has its own copy, since what is in the
 * apartments changes from one to the next. The standard one until it is changed here or an
 * inspector's suggestion is approved; a room type can still adjust its own on top.
 */
function PropertyChecklist({ propertyId, name, onClose }: { propertyId: string; name: string; onClose: () => void }) {
  const current = api.inspection.propertyChecklist.useQuery({ propertyId });
  const utils = api.useUtils();
  const [draft, setDraft] = useState<ChecklistSection[] | null>(null);
  const save = api.inspection.setPropertyChecklist.useMutation({
    onSuccess: () => {
      void utils.inspection.propertyChecklist.invalidate({ propertyId });
      void utils.inspection.roomTypeChecklist.invalidate();
      onClose();
    },
  });
  const sections = draft ?? current.data?.sections ?? [];
  return (
    <Popup
      title={`${name} — checklist`}
      subtitle={
        current.data?.own
          ? "This property's own copy — every room here is inspected with it, unless its room type has its own. Inspections already planned keep theirs."
          : "Using the standard checklist. Change anything to make this property's own copy."
      }
      onClose={onClose}
    >
      {current.isLoading ? (
        <p className="text-ink-500 text-sm font-light">Loading…</p>
      ) : (
        <div className="space-y-4">
          <ChecklistEditor sections={sections} onChange={setDraft} />
          <FormError message={save.error ? friendlyError(save.error) : null} />
          <div className="bg-ink-50/95 sticky bottom-0 flex flex-wrap justify-end gap-2 py-3">
            {current.data?.own && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => window.confirm(`Put ${name} back on the standard checklist? Its own items, approved suggestions included, are dropped.`) && save.mutate({ propertyId, sections: null })}
              >
                Back to the standard checklist
              </Button>
            )}
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" disabled={!draft || save.isPending} onClick={() => draft && save.mutate({ propertyId, sections: cleanChecklist(draft) })}>
              {save.isPending ? "Saving…" : "Save for this property"}
            </Button>
          </div>
        </div>
      )}
    </Popup>
  );
}

/**
 * What the inspectors suggest adding to a property's checklist (doc §6.10) — approved, with the
 * wording and count put right if need be, or declined, by someone who approves checklists.
 */
function SuggestionInbox({ eventId, suggestions, canApprove }: { eventId: string; suggestions: PendingSuggestion[]; canApprove: boolean }) {
  const utils = api.useUtils();
  const approvers = api.inspection.approvers.useQuery(undefined, { enabled: suggestions.length > 0 && !canApprove });
  const decide = api.inspection.decideSuggestion.useMutation({ onSuccess: () => void utils.inspection.overview.invalidate({ eventId }) });
  const [edits, setEdits] = useState<Record<string, { label: string; expected: number | null }>>({});
  if (!suggestions.length) return null;
  const names = approvers.data?.people.map((one) => one.name?.split(" ")[0] ?? one.email).join(" or ");
  return (
    <div className="border-ink-200/60 overflow-hidden rounded-xl border bg-white">
      <div className="border-ink-200/60 border-b px-4 py-3">
        <p className="text-ink-900 font-semibold">Suggested for the checklists · {suggestions.length}</p>
        <p className="text-ink-500 text-[12px] font-light">
          {canApprove ? "Found by the inspectors, not on the list yet. Approve to add it to the property's checklist for every inspection from now on." : `Waiting for ${names || "the office"} to approve.`}
        </p>
      </div>
      <ul className="divide-ink-200/40 divide-y">
        {suggestions.map((one) => {
          const edit = edits[one.id] ?? { label: one.label, expected: one.expected };
          return (
            <li key={one.id} className="flex flex-col gap-2 px-4 py-3 md:flex-row md:items-center">
              <div className="min-w-0 flex-1">
                {canApprove ? (
                  <div className="flex items-center gap-2">
                    <Input className="max-w-xs py-1 text-[13px]" value={edit.label} onChange={(e) => setEdits({ ...edits, [one.id]: { ...edit, label: e.target.value } })} aria-label="What it is" />
                    {one.kind === "inventory" && (
                      <Input
                        type="number"
                        min={0}
                        className="w-20 py-1 text-right text-[13px]"
                        value={edit.expected ?? ""}
                        onChange={(e) => setEdits({ ...edits, [one.id]: { ...edit, expected: e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value))) } })}
                        aria-label="How many"
                      />
                    )}
                  </div>
                ) : (
                  <p className="text-ink-900 text-[13px] font-medium">
                    {one.label}
                    {one.expected !== null ? ` × ${one.expected}` : ""}
                  </p>
                )}
                <p className="text-ink-500 mt-0.5 text-[12px] font-light">
                  {one.property.name} · {one.area} · {one.kind === "inventory" ? "to count" : "should work"} · suggested by {one.suggestedBy?.name?.split(" ")[0] ?? "someone"} on{" "}
                  <Link href={`/inspections/${one.inspection.id}`} className="text-brand-700 hover:underline">
                    {one.unit.split(" · ").pop()}
                  </Link>
                </p>
              </div>
              {canApprove && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    className="px-3 py-1 text-[12px]"
                    disabled={decide.isPending || !edit.label.trim()}
                    onClick={() => decide.mutate({ id: one.id, approve: true, label: edit.label.trim(), expected: one.kind === "inventory" ? edit.expected : undefined })}
                  >
                    Approve
                  </Button>
                  <Button type="button" variant="secondary" className="px-3 py-1 text-[12px]" disabled={decide.isPending} onClick={() => decide.mutate({ id: one.id, approve: false })}>
                    Decline
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="px-4">
        <FormError message={decide.error ? friendlyError(decide.error) : null} />
      </div>
    </div>
  );
}

/**
 * What needs someone (doc §6.10): open defects to judge or give a task, and fixed ones to check —
 * by property, then room in the building's order, the most serious first in each room. Each reads
 * with the item it was found on, and its photos.
 */
function DefectInbox({ eventId, inbox, rooms }: { eventId: string; inbox: InboxDefect[]; rooms: Apartment[] }) {
  const today = dayKey(new Date());
  // How soon each room's guests come (Ami, 2026-12-11: "the urgency of each unit depending on how
  // many days we have before check-in"): the soonest first.
  const arrivalOf = useMemo(() => new Map(rooms.map((room) => [room.slotId, { day: nextArrival(room, today), ready: room.readiness === "READY" }])), [rooms, today]);
  const utils = api.useUtils();
  const refresh = () => void utils.inspection.overview.invalidate({ eventId });
  const update = api.inspection.updateDefect.useMutation({ onSuccess: refresh });
  const check = api.inspection.check.useMutation({ onSuccess: refresh });
  const fixed = api.inspection.fixedAndChecked.useMutation({ onSuccess: refresh });
  const [ready, setReady] = useState<string | null>(null);
  const [tasking, setTasking] = useState<InboxDefect | null>(null);
  const groups = useMemo(() => {
    const byProperty = new Map<string, { id: string; name: string; rooms: Map<string, { unit: string; inspectionId: string | null; defects: InboxDefect[] }> }>();
    for (const defect of inbox) {
      const property = byProperty.get(defect.propertyId) ?? { id: defect.propertyId, name: defect.slot.category.property.name, rooms: new Map() };
      const room = property.rooms.get(defect.slotId) ?? { unit: defect.unit.split(" · ").slice(1).join(" · "), inspectionId: defect.inspectionId, defects: [] };
      room.defects.push(defect);
      property.rooms.set(defect.slotId, room);
      byProperty.set(defect.propertyId, property);
    }
    const soonest = (slotId: string) => arrivalOf.get(slotId)?.day ?? "9999";
    return [...byProperty.values()]
      .map((property) => ({ ...property, rooms: new Map([...property.rooms.entries()].sort((a, b) => soonest(a[0]).localeCompare(soonest(b[0])))) }))
      .sort((a, b) => soonest([...a.rooms.keys()][0]!).localeCompare(soonest([...b.rooms.keys()][0]!)));
  }, [inbox, arrivalOf]);
  if (!inbox.length) return null;
  const stopping = inbox.filter((defect) => defect.status === "OPEN" && (defect.severity === "BEFORE_CHECK_IN" || defect.severity === "NOT_SURE")).length;
  const toCheck = inbox.filter((defect) => defect.status === "FIXED").length;
  const noTask = inbox.filter((defect) => defect.status === "OPEN" && !defect.task).length;
  return (
    <div className="border-ink-200/60 overflow-hidden rounded-xl border bg-white">
      <div className="border-ink-200/60 flex flex-wrap items-end justify-between gap-3 border-b px-4 py-3">
        <div>
          <p className="text-ink-900 font-semibold">Defect inbox · {inbox.length}</p>
          <p className="text-ink-500 text-[12px] font-light">Judge the &ldquo;not sure&rdquo; ones, give each a cleaning, maintenance or other task, and check them once fixed.</p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          {stopping > 0 && <span className="rounded-full bg-[#fbd5dc] px-2.5 py-0.5 font-semibold text-[#8f1d35]">{stopping} stop a check-in</span>}
          {noTask > 0 && <span className="bg-ink-50 text-ink-700 ring-ink-200 rounded-full px-2.5 py-0.5 font-medium ring-1">{noTask} without a task</span>}
          {toCheck > 0 && <span className="rounded-full bg-[#fde3c4] px-2.5 py-0.5 font-semibold text-[#8a4b00]">{toCheck} to check</span>}
        </div>
      </div>
      {groups.map((property) => (
        <div key={property.id}>
          <div className="bg-ink-50/70 border-ink-200/60 flex items-center justify-between gap-2 border-b px-4 py-2">
            <p className="text-ink-900 text-[13px] font-semibold">{property.name}</p>
            <Link href={`/events/${eventId}/operations/reports/${property.id}`} className="text-brand-700 text-[12px] font-medium hover:underline">
              Report →
            </Link>
          </div>
          {[...property.rooms.entries()].map(([slotId, room]) => (
            <div key={slotId} className="border-ink-200/40 grid gap-x-4 border-b px-4 py-3 last:border-b-0 md:grid-cols-[110px_1fr]">
              <p className="text-ink-900 pt-0.5 text-[13px] font-semibold">
                {room.inspectionId ? (
                  <Link href={`/inspections/${room.inspectionId}`} className="hover:underline">
                    {room.unit}
                  </Link>
                ) : (
                  room.unit
                )}
                {arrivalOf.get(slotId)?.day ? (
                  <span className="text-ink-500 mt-0.5 block text-[11px] font-light">
                    Check-in {formatDate(parseDay(arrivalOf.get(slotId)!.day!))}
                    <CountDown day={arrivalOf.get(slotId)!.day!} today={today} ready={false} />
                  </span>
                ) : null}
              </p>
              <ul className="divide-ink-200/40 divide-y">
                {room.defects.map((defect) => (
                  <li key={defect.id} className="flex flex-col gap-2 py-2 first:pt-0 last:pb-0 md:flex-row md:items-center">
                    <div className="flex min-w-0 flex-1 gap-3">
                      {defect.photos[0] ? (
                        <a href={defect.photos[0].url} target="_blank" rel="noreferrer" className="relative shrink-0">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={defect.photos[0].url} alt="" className="h-12 w-12 rounded-lg object-cover" />
                          {defect.photos.length > 1 && <span className="absolute right-0.5 bottom-0.5 rounded bg-black/60 px-1 text-[10px] text-white">+{defect.photos.length - 1}</span>}
                        </a>
                      ) : (
                        <span className="bg-ink-50 text-ink-300 flex h-12 w-12 shrink-0 items-center justify-center rounded-lg text-[11px]">no photo</span>
                      )}
                      <div className="min-w-0">
                        <p className="text-ink-900 text-[14px] leading-snug font-medium">{defect.headline}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] font-light">
                          <DefectBadge defect={defect} />
                          {defect.source !== "TEAM" && (
                            <span className="rounded-full bg-[#efe9ff] px-2 py-0.5 text-[10px] font-bold tracking-wide text-[#5b3fd0] uppercase">
                              {defect.source === "GUEST_CHECK_IN" ? "Guests: not as in the report" : "From the guests"}
                              {defect.reporterName ? ` · ${defect.reporterName}` : ""}
                            </span>
                          )}
                          {defect.area && <span className="text-ink-500">{defect.area}</span>}
                          {defect.status === "OPEN" && <span className="text-ink-500">· {defectStatusLabels[defect.status]}</span>}
                          {defect.task && (
                            <Link href={`/tasks/${defect.task.id}`} className="text-brand-700 hover:underline">
                              · task{defect.task.assignees.length ? ` with ${defect.task.assignees.map((person) => person.name?.split(" ")[0]).join(", ")}` : ""}
                              {defect.task.deadline ? `, by ${formatDate(defect.task.deadline)}` : ""}
                            </Link>
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2 md:justify-end">
                      {defect.severity === "NOT_SURE" && (
                        <Select className="w-auto py-1 text-[12px]" value="" onChange={(e) => e.target.value && update.mutate({ id: defect.id, severity: e.target.value as DefectSeverity })}>
                          <option value="">Decide how serious…</option>
                          {(["BEFORE_CHECK_IN", "MUST_FIX", "DOCUMENT"] as DefectSeverity[]).map((severity) => (
                            <option key={severity} value={severity}>
                              {severityLabels[severity]}
                            </option>
                          ))}
                        </Select>
                      )}
                      {defect.status === "OPEN" && !defect.task && (
                        <Button type="button" variant="secondary" className="px-3 py-1 text-[12px]" onClick={() => setTasking(defect)}>
                          Make a task
                        </Button>
                      )}
                      {defect.status === "OPEN" && (
                        <Button
                          type="button"
                          className="bg-[#0a7a47] px-3 py-1 text-[12px] hover:bg-[#086a3d]"
                          disabled={fixed.isPending}
                          title="Fixed and checked — its task is done, and the room's inspection sheet shows it as it now is"
                          onClick={() => fixed.mutate({ id: defect.id }, { onSuccess: (result) => result.readiness === "READY" && setReady(defect.unit) })}
                        >
                          ✓ Fixed
                        </Button>
                      )}
                      {defect.status === "FIXED" && (
                        <>
                          <Button type="button" className="px-3 py-1 text-[12px]" onClick={() => check.mutate({ id: defect.id, fixed: true })}>
                            Checked — fixed
                          </Button>
                          <Button type="button" variant="danger" className="px-3 py-1 text-[12px]" onClick={() => check.mutate({ id: defect.id, fixed: false })}>
                            Not fixed
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ))}
      {ready && <p className="bg-[#d9f99d] px-4 py-2.5 text-[13px] font-medium text-[#2f4a00]">🎉 {ready} is ready for check-in.</p>}
      {tasking && <DefectTaskPopup defect={{ ...tasking, description: tasking.headline }} onClose={() => setTasking(null)} onDone={() => (setTasking(null), refresh())} />}
    </div>
  );
}

export function DefectTaskPopup({ defect, onClose, onDone }: { defect: { id: string; description: string; severity: DefectSeverity }; onClose: () => void; onDone: () => void }) {
  const team = api.user.list.useQuery();
  const [kind, setKind] = useState<"Cleaning" | "Maintenance" | "Other">(/clean|dirty|smell|dust|stain/i.test(defect.description) ? "Cleaning" : "Maintenance");
  const [assigneeId, setAssigneeId] = useState("");
  const [deadline, setDeadline] = useState("");
  const make = api.inspection.defectTask.useMutation({ onSuccess: onDone });
  return (
    <Popup size="medium" title="Make a task for this defect" subtitle={defect.description} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          make.mutate({ defectId: defect.id, kind, assigneeIds: assigneeId ? [assigneeId] : [], deadline });
        }}
      >
        <div className="flex flex-wrap gap-2">
          {(["Cleaning", "Maintenance", "Other"] as const).map((one) => (
            <button
              key={one}
              type="button"
              onClick={() => setKind(one)}
              className={`rounded-full border px-4 py-1.5 text-[13px] ${kind === one ? "border-brand-500 bg-brand-50 text-brand-800 font-medium" : "border-ink-200 text-ink-700"}`}
            >
              {one}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Who fixes it">
            <Select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
              <option value="">Nobody yet</option>
              {(team.data ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name ?? person.email}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="By">
            <Input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </Field>
        </div>
        <p className="text-ink-500 text-xs font-light">When the task is marked Done, the defect waits to be checked on the apartment.</p>
        <FormError message={make.error ? friendlyError(make.error) : null} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={make.isPending}>
            {make.isPending ? "Making…" : "Make the task"}
          </Button>
        </div>
      </form>
    </Popup>
  );
}
