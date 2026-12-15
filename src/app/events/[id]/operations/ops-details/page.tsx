import { notFound, redirect } from "next/navigation";

import { EventTabs } from "~/app/_components/event-tabs";
import { OperationsArea } from "~/app/_components/operations";
import { PageHeader } from "~/app/_components/ui";
import { formatRange } from "~/lib/format";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

export const metadata = { title: "Ops details" };

/** §6.15 — what is included at each property, and what is still to decide (the team, 2026-12-15). */
export default async function EventOpsDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const { id } = await params;
  const event = await api.event.byId({ id });
  if (!event) notFound();
  return (
    <>
      <PageHeader back={{ href: "/events", label: "All events" }} title={event.name} subtitle={`Operations · ${formatRange(event.startDate, event.endDate)}`} />
      <EventTabs eventId={event.id} />
      <OperationsArea eventId={event.id} view="ops-details" />
    </>
  );
}
