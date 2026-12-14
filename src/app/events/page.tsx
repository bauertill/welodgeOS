import Link from "next/link";
import { redirect } from "next/navigation";

import { NewEventPanel } from "~/app/_components/event-form";
import { DeleteEventButton } from "~/app/_components/delete-event-button";
import { EventMapLive } from "~/app/_components/event-map-live";
import { OpenEventLink } from "~/app/_components/open-event-link";
import { EmptyState } from "~/app/_components/ui";
import { formatRange } from "~/lib/format";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

export const metadata = { title: "Events" };

const statusLabels = { PLANNING: "Planning", ACTIVE: "Active", CLOSED: "Closed" } as const;

/** "On now", "Starts in 19 months", "Ended" — how far off the event is, in words. */
function when(start: Date, end: Date, now: Date) {
  if (now > end) return "Ended";
  if (now >= start) return "On now";
  const days = Math.ceil((start.getTime() - now.getTime()) / 86_400_000);
  if (days < 60) return `Starts in ${days} day${days === 1 ? "" : "s"}`;
  const months = Math.round(days / 30.4);
  return `Starts in ${months} months`;
}

/**
 * The front page since the dashboard was hidden (the owner 2026-12-03: "welcome to We Lodge OS,
 * what event are you on"): a welcome, then each event as a card with its own little map — the
 * active ones first and widest — opening its properties board.
 */
export default async function EventsPage() {
  const session = await auth();
  if (!session?.user) redirect("/signin");

  const events = await api.event.home();
  const now = new Date();
  const firstName = session.user.name?.split(" ")[0] ?? session.user.email?.split("@")[0] ?? "there";
  const order = { ACTIVE: 0, PLANNING: 1, CLOSED: 2 } as const;
  const sorted = [...events].sort((a, b) => order[a.status] - order[b.status] || a.startDate.getTime() - b.startDate.getTime());

  return (
    <div className="mx-auto max-w-6xl">
      <div className="brand-gradient relative overflow-hidden rounded-2xl px-6 py-10 text-white shadow-sm md:px-10 md:py-12">
        <div className="pointer-events-none absolute -top-16 -right-16 h-64 w-64 rounded-full bg-white/10" />
        <div className="pointer-events-none absolute right-24 -bottom-24 h-48 w-48 rounded-full bg-white/10" />
        <p className="text-[12px] font-medium tracking-[0.18em] text-white/70 uppercase">Welcome to We Lodge OS</p>
        <h1 className="mt-2 text-3xl font-semibold md:text-4xl">Hi {firstName}, which event are you working on?</h1>
        <p className="mt-3 max-w-2xl text-[15px] font-light text-white/85">
          Pick one to open its properties board. Sales, tasks and updates are in the menu — on the left, or ☰ at the top on a phone.
        </p>
      </div>

      {sorted.length === 0 ? (
        <div className="mt-8">
          <EmptyState title="No events yet" description="An event is where everything else hangs off. Create one, then start its properties board." />
        </div>
      ) : (
        <div className="mt-8 grid gap-6 md:grid-cols-2">
          {sorted.map((event) => {
            const wide = event.status === "ACTIVE";
            const place = [event.city, event.country].filter(Boolean).join(", ");
            return (
              <div
                key={event.id}
                className={`group border-ink-200/70 overflow-hidden rounded-2xl border bg-white shadow-sm transition-shadow hover:shadow-md ${wide ? "md:col-span-2" : ""}`}
              >
                <OpenEventLink eventId={event.id} className="block">
                  <div className={`brand-gradient relative ${wide ? "h-44 md:h-56" : "h-44"}`}>
                    <EventMapLive points={event.points} venues={event.venues} wide={wide} />
                    <span className="absolute top-4 left-4 rounded-full bg-white/90 px-3 py-1 text-[11px] font-medium text-[#614FC9]">
                      {when(event.startDate, event.endDate, now)}
                    </span>
                    {/* Top right, clear of the map's own logo and credits along the foot. */}
                    <div className="absolute top-4 right-4 flex flex-col items-end gap-1 text-right">
                      {place && (
                        <span className="text-[12px] font-semibold tracking-[0.18em] text-white uppercase drop-shadow">
                          {event.city && event.city.toLowerCase() !== "many" ? event.city : (event.country ?? place)}
                        </span>
                      )}
                      {event.venues.length > 0 && (
                        <span className="hidden text-[11px] font-light text-white/85 drop-shadow sm:inline">
                          <span className="text-[#FFD166]">○</span> venues · ● properties
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="px-6 pt-5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <h2 className="text-ink-900 group-hover:text-brand-700 text-xl font-semibold">{event.name}</h2>
                      <span className="text-ink-500 text-[12px] tracking-wider uppercase">{statusLabels[event.status]}</span>
                    </div>
                    <p className="text-ink-500 mt-1 text-sm font-light">
                      {place || "Place not set"} · {formatRange(event.startDate, event.endDate)}
                    </p>
                  </div>
                </OpenEventLink>
                <div className="flex flex-wrap items-end justify-between gap-4 px-6 pt-4 pb-5">
                  <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:flex">
                    {[
                      ["Properties", event.properties],
                      ["Shortlisted", event.shortlisted],
                      ["Sales requests", event._count.salesRequests],
                      ["Room-nights", event._count.roomNights],
                    ].map(([label, value]) => (
                      <div key={label}>
                        <dt className="text-ink-500 text-[11px] tracking-wider uppercase">{label}</dt>
                        <dd className="text-ink-900 text-lg font-semibold">{Number(value).toLocaleString("en-US")}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="flex items-center gap-4 text-[13px] whitespace-nowrap">
                    <Link href={`/events/${event.id}/edit`} className="text-ink-500 hover:text-brand-700">
                      Edit
                    </Link>
                    <Link href={`/events/${event.id}/inventory`} className="text-ink-500 hover:text-brand-700">
                      Inventory
                    </Link>
                    <DeleteEventButton id={event.id} name={event.name} properties={event.properties} />
                    <OpenEventLink eventId={event.id} className="text-brand-700 hover:text-brand-400 font-medium">
                      Open →
                    </OpenEventLink>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-ink-200/70 pt-6">
        <p className="text-ink-500 text-sm font-light">A new championship, congress or tour to find accommodation for?</p>
        <NewEventPanel />
      </div>
    </div>
  );
}
