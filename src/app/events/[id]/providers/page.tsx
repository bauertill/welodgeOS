import { notFound, redirect } from "next/navigation";

import { EventTabs } from "~/app/_components/event-tabs";
import { EventProviders } from "~/app/_components/provider-list";
import { PageHeader } from "~/app/_components/ui";
import { formatRange } from "~/lib/format";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

export const metadata = { title: "Providers" };

/** §3.9 — the landlords, chains and groups of this event's properties (the owner, 2026-12-01). */
export default async function EventProvidersPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const { id } = await params;
  const event = await api.event.byId({ id });
  if (!event) notFound();
  return (
    <>
      <PageHeader back={{ href: "/events", label: "All events" }} title={event.name} subtitle={`Providers · ${formatRange(event.startDate, event.endDate)}`} />
      <EventTabs eventId={event.id} />
      <EventProviders eventId={event.id} />
    </>
  );
}
