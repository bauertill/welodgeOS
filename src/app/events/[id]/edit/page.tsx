import { notFound, redirect } from "next/navigation";

import { HistorySection } from "~/app/_components/activity-log";
import { EventForm } from "~/app/_components/event-form";
import { EventPeriods } from "~/app/_components/event-periods";
import { EventTeam } from "~/app/_components/event-team";
import { PlacesOfInterest } from "~/app/_components/places-of-interest";
import { PageHeader } from "~/app/_components/ui";
import { dayKey } from "~/lib/dates";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

export const metadata = { title: "Edit event" };

export default async function EditEventPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/signin");

  const { id } = await params;
  const event = await api.event.byId({ id });
  if (!event) notFound();

  return (
    <>
      <PageHeader
        back={{ href: `/events/${event.id}`, label: event.name }}
        title={`Edit ${event.name}`}
      />

      <EventForm
        initial={{
          id: event.id,
          name: event.name,
          city: event.city ?? "",
          country: event.country ?? "",
          startDate: dayKey(event.startDate),
          endDate: dayKey(event.endDate),
          status: event.status,
          currency: event.currency,
          invoiceCode: event.invoiceCode ?? "",
          abaninjaProductCode: event.abaninjaProductCode ?? "",
                  travelByBike: event.travelByBike,
        }}
      />

      <div id="team" className="mt-5 scroll-mt-6">
        <EventTeam
          eventId={event.id}
          projectLeadId={event.projectLead?.id ?? null}
          accommodationManagerIds={event.accommodationManagers.map((person) => person.id)}
        />
      </div>

      {/* Named periods with their own rates, like LA28's Olympics and Paralympics (doc §3.10). */}
      <div id="periods" className="mt-5 scroll-mt-6">
        <EventPeriods eventId={event.id} eventStart={dayKey(event.startDate)} eventEnd={dayKey(event.endDate)} />
      </div>

      {/* Part of setting the event up (doc §3.7): the Properties tab only
          measures to these. */}
      <div id="places" className="mt-5 scroll-mt-6">
        <PlacesOfInterest eventId={event.id} />
      </div>

      <div className="mt-5">
          <HistorySection entity="Event" entityId={event.id} className="" />
      </div>
    </>
  );
}
