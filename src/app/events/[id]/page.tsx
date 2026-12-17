import { notFound, redirect } from "next/navigation";

import { AddToList } from "~/app/_components/add-to-list";
import { EventTabs } from "~/app/_components/event-tabs";
import { RoomingSubmittedNotice } from "~/app/_components/rooming-list";
import {
  ScoutingList,
  ScoutingStatusKey,
} from "~/app/_components/scouting-list";
import { Card, PageHeader } from "~/app/_components/ui";
import { formatRange } from "~/lib/format";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

export default async function EventPropertiesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  /** ?view=map opens the map straight away — the link the team bookmarks (2026-12-17). */
  searchParams: Promise<{ view?: string }>;
}) {
  const session = await auth();
  const { id } = await params;
  const view = (await searchParams).view === "map" ? "map" : "list";
  // Signed out, a bookmark to the map comes back to the map after signing in.
  if (!session?.user) redirect(`/signin?callbackUrl=${encodeURIComponent(`/events/${id}${view === "map" ? "?view=map" : ""}`)}`);
  const event = await api.event.byId({ id });

  if (!event) notFound();

  // The map and the list both read from the event's places of interest
  // (doc §3.7) — the map shows all of them, the list measures to the venues.
  const places = event.placesOfInterest.map((place) => ({
    id: place.id,
    // Stars in front of a name are said by its stars instead (2026-11-25).
    name: place.stars ? place.name.replace(/^\s*[1-5]\s*\*\s*/, "") : place.name,
    stars: place.stars,
    category: place.category,
    lines: place.lines,
    layerId: place.layerId,
    color: place.layer?.color ?? null,
    layerName: place.layer?.name ?? null,
    notes: place.notes,
    address: place.address,
    measured: place.layer ? place.layer.measured : place.category === "VENUE",
    latitude: place.latitude,
    longitude: place.longitude,
  }));

  return (
    <>
      <PageHeader
        back={{ href: "/events", label: "All events" }}
        title={event.name}
        subtitle={`Properties · ${formatRange(event.startDate, event.endDate)}${
          event.city ? ` · ${event.city}` : ""
        }`}
        action={
          <div className="flex items-start gap-2">
            <AddToList eventId={event.id} eventName={event.name} />
          </div>
        }
      />

      <EventTabs eventId={event.id} />

      <RoomingSubmittedNotice eventId={event.id} />

      <ScoutingList eventId={event.id} places={places} layers={event.mapLayers} initialView={view} />

      <Card className="mt-8">
        <h2 className="text-ink-900 mb-3 text-[15px] font-medium">
          What the groups and statuses mean
        </h2>
        <ScoutingStatusKey />
      </Card>
    </>
  );
}
