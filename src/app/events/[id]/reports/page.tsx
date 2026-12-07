import { notFound, redirect } from "next/navigation";

import { EventReports } from "~/app/_components/event-reports";
import { EventTabs } from "~/app/_components/event-tabs";
import { PageHeader } from "~/app/_components/ui";
import { formatRange } from "~/lib/format";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

export const metadata = { title: "Reports" };

/** §3.13 — feedback reports from exploring the event's areas. */
export default async function EventReportsPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const { id } = await params;
  const event = await api.event.byId({ id });
  if (!event) notFound();
  return (
    <>
      <PageHeader back={{ href: "/events", label: "All events" }} title={event.name} subtitle={`Reports · ${formatRange(event.startDate, event.endDate)}`} />
      <EventTabs eventId={event.id} />
      <EventReports eventId={event.id} />
    </>
  );
}
