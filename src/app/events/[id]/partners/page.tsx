import { notFound, redirect } from "next/navigation";

import { EventTabs } from "~/app/_components/event-tabs";
import { PartnerList } from "~/app/_components/partners";
import { PageHeader } from "~/app/_components/ui";
import { formatRange } from "~/lib/format";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

export const metadata = { title: "Partners" };

/** §3.15 — the city, tourism and other offices we work with on this event. */
export default async function EventPartnersPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const { id } = await params;
  const event = await api.event.byId({ id });
  if (!event) notFound();
  return (
    <>
      <PageHeader back={{ href: "/events", label: "All events" }} title={event.name} subtitle={`Partners · ${formatRange(event.startDate, event.endDate)}`} />
      <EventTabs eventId={event.id} />
      <PartnerList eventId={event.id} />
    </>
  );
}
