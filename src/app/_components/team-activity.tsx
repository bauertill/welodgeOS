"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { FormError, friendlyError, Input, Select } from "~/app/_components/form";
import { Card } from "~/app/_components/ui";
import { formatDate, formatMomentInWords } from "~/lib/format";
import { api, type RouterOutputs } from "~/trpc/react";

type Line = RouterOutputs["activity"]["feed"]["lines"][number];
type Area = Line["area"];

const AREAS: Area[] = ["Properties", "Sales", "Rooms", "Tasks", "Events", "Team", "Other"];
const RANGES = [
  { days: 1, label: "Today" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
] as const;

const AREA_STYLE: Record<Area, string> = {
  Properties: "bg-[#eef4ff] text-[#2b4f9e]",
  Sales: "bg-[#f3eefc] text-brand-700",
  Rooms: "bg-[#e9f7ef] text-[#1f7a4a]",
  Tasks: "bg-[#fff6e0] text-[#7a5600]",
  Events: "bg-[#fdeef2] text-[#a3244a]",
  Team: "bg-[#eef0f3] text-[#3d4655]",
  Other: "bg-[#eef0f3] text-[#6b7280]",
};

const dayKeyUtc = (date: Date) => date.toISOString().slice(0, 10);
const time = (date: Date, timeZone?: string) => date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
/** Where a time zone is, as people say it: "America/Los_Angeles" → "Los Angeles". */
const place = (timeZone: string) => (timeZone.split("/").at(-1) ?? timeZone).replaceAll("_", " ");
/** Its short name on that day: "PST", "CET", "GMT+2". */
const zoneName = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" }).formatToParts(date).find((part) => part.type === "timeZoneName")?.value ?? "";
/** Whether a time zone is one this browser knows — a bad one would break the whole page. */
const knownZone = (timeZone: string | null | undefined): timeZone is string => {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
};
const nameOf = (person: { name: string | null; email: string | null } | null) => (person ? (person.name ?? person.email ?? "Someone") : "Clients and OS");

/**
 * Who does what (doc §2.15, the owner 2026-12-08), for admins: each person's changes over the
 * days chosen — how many, where, rooms moved, through Claude — and below, every change itself.
 */
export function TeamActivity() {
  const [days, setDays] = useState<number>(7);
  const [actorId, setActorId] = useState<string>("");
  const [area, setArea] = useState<Area | "">("");
  const [search, setSearch] = useState("");
  const range = useMemo(() => {
    const to = new Date();
    const from = new Date(to.getTime() - (days - 1) * 86_400_000);
    return { from: dayKeyUtc(from), to: dayKeyUtc(to) };
  }, [days]);

  const summary = api.activity.summary.useQuery(range);
  const feed = api.activity.feed.useInfiniteQuery(
    { ...range, actorId: actorId || undefined, area: area || undefined, search: search.trim() || undefined },
    { getNextPageParam: (page) => page.nextBefore ?? undefined },
  );
  const lines = feed.data?.pages.flatMap((page) => page.lines) ?? [];
  const byDay = useMemo(() => {
    const groups: { day: string; at: Date; lines: Line[] }[] = [];
    for (const line of lines) {
      const day = line.at.toDateString();
      const last = groups.at(-1);
      if (last?.day === day) last.lines.push(line);
      else groups.push({ day, at: line.at, lines: [line] });
    }
    return groups;
  }, [lines]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {RANGES.map((one) => (
          <button
            key={one.days}
            type="button"
            onClick={() => setDays(one.days)}
            className={`rounded-full px-4 py-1.5 text-[13px] ${days === one.days ? "bg-brand-700 text-white" : "border-ink-200 text-ink-700 hover:bg-ink-50 border bg-white font-light"}`}
          >
            {one.label}
          </button>
        ))}
      </div>

      <Card>
        <h2 className="text-ink-900 text-[15px] font-medium">Who did what</h2>
        <p className="text-ink-500 mt-0.5 mb-3 text-[13px] font-light">
          Every change each person made, as OS records it — click someone to see only theirs below. Opening and reading pages is not counted.
        </p>
        <FormError message={friendlyError(summary.error)} />
        {summary.isLoading ? (
          <p className="text-ink-500 text-sm font-light">Loading…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-ink-500 border-ink-200/70 border-b text-left text-xs font-light">
                  <th className="py-2 pr-3 font-light">Person</th>
                  <th className="py-2 pr-3 text-right font-light">Changes</th>
                  <th className="py-2 pr-3 font-light">Where</th>
                  <th className="py-2 pr-3 text-right font-light">Room-nights moved</th>
                  <th className="py-2 pr-3 text-right font-light">Through Claude</th>
                  <th className="py-2 pr-3 font-light">{days > 1 ? `Day by day (${summary.data?.days.length ?? days} days)` : ""}</th>
                  <th className="py-2 font-light">Last active</th>
                </tr>
              </thead>
              <tbody className="divide-ink-200/50 divide-y">
                {summary.data?.people.map((person) => {
                  const max = Math.max(1, ...person.perDay);
                  const chosen = actorId === person.id;
                  return (
                    <tr
                      key={person.id}
                      onClick={() => setActorId(chosen ? "" : person.id)}
                      className={`cursor-pointer ${chosen ? "bg-[#f3eefc]" : "hover:bg-ink-50"} ${person.changes === 0 ? "text-ink-500" : ""}`}
                    >
                      <td className="text-ink-900 py-2 pr-3 font-medium">{nameOf(person)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{person.changes}</td>
                      <td className="py-2 pr-3">
                        <div className="flex flex-wrap gap-1">
                          {person.areas.map(({ area: a, count }) => (
                            <span key={a} className={`rounded-full px-2 py-0.5 text-[11px] ${AREA_STYLE[a]}`}>
                              {a} {count}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{person.roomNights || "—"}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{person.viaClaude || "—"}</td>
                      <td className="py-2 pr-3">
                        {days > 1 && (
                          <div className="flex h-6 items-end gap-px" title={`Active on ${person.daysActive} of ${person.perDay.length} days`}>
                            {person.perDay.map((count, index) => (
                              <span
                                key={index}
                                className={count ? "bg-brand-700/70 rounded-sm" : "bg-ink-200/60 rounded-sm"}
                                style={{ width: Math.max(2, Math.min(8, 240 / person.perDay.length)), height: count ? `${Math.max(15, (count / max) * 100)}%` : "2px" }}
                              />
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="text-ink-500 py-2 font-light whitespace-nowrap">{person.lastActive ? formatMomentInWords(person.lastActive) : "Never"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="text-ink-900 mr-2 text-[15px] font-medium">Every change</h2>
          <Select value={actorId} onChange={(e) => setActorId(e.target.value)} className="w-auto">
            <option value="">Everyone in the team</option>
            {summary.data?.people.map((person) => (
              <option key={person.id} value={person.id}>
                {nameOf(person)}
              </option>
            ))}
            <option value="none">Clients and OS (no one in the team)</option>
          </Select>
          <Select value={area} onChange={(e) => setArea(e.target.value as Area | "")} className="w-auto">
            <option value="">All areas</option>
            {AREAS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </Select>
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search — a hotel, a client, a word" className="max-w-xs min-w-[200px] flex-1" />
        </div>
        <FormError message={friendlyError(feed.error)} />
        {feed.isLoading ? (
          <p className="text-ink-500 text-sm font-light">Loading…</p>
        ) : lines.length === 0 ? (
          <p className="text-ink-500 text-sm font-light">Nothing in these days.</p>
        ) : (
          <div className="space-y-5">
            {byDay.map((group) => (
              <div key={group.day}>
                <p className="text-ink-500 mb-1 text-[11px] font-medium tracking-[0.12em] uppercase">{formatDate(group.at)}</p>
                <ul className="divide-ink-200/50 divide-y">
                  {group.lines.map((line) => (
                    <ActivityLine key={line.id} line={line} />
                  ))}
                </ul>
              </div>
            ))}
            {feed.hasNextPage && (
              <button type="button" disabled={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()} className="text-brand-700 text-[13px] hover:underline">
                {feed.isFetchingNextPage ? "Loading…" : "Show older"}
              </button>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

function ActivityLine({ line }: { line: Line }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2 text-[13px]">
      <LocalTime at={line.at} timeZone={line.actor?.timeZone} />
      {line.viaClaude ? (
        // Done through Claude (the owner, 2026-12-17): "Claude" and the meeting it came from, not the
        // name of whoever was talking to it — that stays on hover, and in the person filter.
        <span className="w-40 shrink-0" title={`Through ${nameOf(line.actor)}'s Claude`}>
          <span className="text-brand-700 block font-medium">Claude</span>
          {line.from && <span className="text-ink-500 line-clamp-2 text-xs font-light">from {line.from}</span>}
        </span>
      ) : (
        <span className="text-ink-900 w-40 shrink-0 truncate font-medium">{nameOf(line.actor)}</span>
      )}
      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${AREA_STYLE[line.area]}`}>{line.area}</span>
      <span className="min-w-0 flex-1">
        {line.thing &&
          (line.thing.href ? (
            <Link href={line.thing.href} className="text-brand-700 hover:underline">
              {line.thing.name}
            </Link>
          ) : (
            <span className="text-ink-700">{line.thing.name}</span>
          ))}
        {line.thing && <span className="text-ink-500"> — </span>}
        <span className="text-ink-700 font-light">{line.summary}</span>
        {line.details && (
          <button type="button" onClick={() => setOpen(!open)} className="text-brand-700 ml-2 text-xs hover:underline">
            {open ? "▾ less" : "▸ details"}
          </button>
        )}
        {open && line.details && <span className="text-ink-500 mt-1 block text-xs font-light whitespace-pre-line">{line.details}</span>}
      </span>
    </li>
  );
}

/**
 * The time a change was made where the person who made it was (the owner, 2026-12-17: "show the
 * activity as it was completed in the local timezone. Also show the timezone"): their clock and
 * their zone, with the viewer's own time on hover. Someone OS knows no zone for — a client, an
 * import, a person not signed in since zones were recorded — shows in the viewer's time.
 */
function LocalTime({ at, timeZone }: { at: Date; timeZone: string | null | undefined }) {
  if (!knownZone(timeZone)) {
    return <span className="text-ink-500 w-32 shrink-0 font-light tabular-nums">{time(at)}</span>;
  }
  const mine = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const otherDay = at.toLocaleDateString("en-CA", { timeZone }) !== at.toLocaleDateString("en-CA", { timeZone: mine });
  return (
    <span className="w-32 shrink-0" title={`${time(at)} your time${mine === timeZone ? "" : ` (${place(mine)})`}`}>
      <span className="text-ink-700 block font-light tabular-nums">
        {time(at, timeZone)}
        {otherDay && <span className="text-ink-500 ml-1 text-[11px]">{at.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone })}</span>}
      </span>
      <span className="text-ink-500 block text-[11px] font-light whitespace-nowrap">
        {place(timeZone)} · {zoneName(at, timeZone)}
      </span>
    </span>
  );
}
