import { notFound, redirect } from "next/navigation";

import { HistorySection } from "~/app/_components/activity-log";
import { ClientEmails } from "~/app/_components/client-emails";
import { EventTabs } from "~/app/_components/event-tabs";
import { PartnerAside, PartnerTopics } from "~/app/_components/partners";
import { RelatedTasks } from "~/app/_components/tasks";
import { Card, PageHeader } from "~/app/_components/ui";
import { UpdateThread } from "~/app/_components/update-thread";
import { partnerHref, partnerKindLabels } from "~/lib/partners";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

export const metadata = { title: "Partner" };

/**
 * One partner, on its event's Partners tab (doc §3.15), laid out as a contractor's page: what we are
 * working on with them, notes and meetings, emails and tasks on the left; its people and details on
 * the right, edited in a popup.
 */
export default async function PartnerPage({ params }: { params: Promise<{ id: string; partnerId: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const { id, partnerId } = await params;
  const partner = await api.partner.byId({ id: partnerId });
  if (!partner) notFound();
  if (partner.eventId !== id) redirect(partnerHref(partner.eventId, partner.id));
  const section = "text-ink-900 mb-3 text-[15px] font-medium";

  return (
    <>
      <PageHeader
        back={{ href: `/events/${id}/partners`, label: `${partner.event.name} · Partners` }}
        title={partner.name}
        subtitle={`${partnerKindLabels[partner.kind]}${partner.about ? ` · ${partner.about}` : ""} · ${partner.event.name}`}
      />
      <EventTabs eventId={id} />
      <div className="grid items-start gap-5 lg:grid-cols-3">
        <div className="min-w-0 space-y-5 lg:col-span-2">
          <Card>
            <h2 className={section}>What we are working on</h2>
            <PartnerTopics partner={partner} />
          </Card>
          <Card>
            <h2 className="text-ink-900 text-[15px] font-medium">Meeting notes and updates</h2>
            <p className="text-ink-500 mt-0.5 mb-3 text-xs font-light">A note, meeting feedback or a call summary — and anyone can reply underneath to comment.</p>
            <UpdateThread partnerId={partner.id} />
          </Card>
          <Card>
            <h2 className={section}>Emails</h2>
            <ClientEmails partnerId={partner.id} contacts={partner.contacts} />
          </Card>
          <Card>
            <h2 className={section}>Tasks</h2>
            <RelatedTasks preset={{ partnerId: partner.id, eventId: partner.eventId }} />
          </Card>
          <HistorySection entity="Partner" entityId={partner.id} />
        </div>
        <PartnerAside partner={partner} />
      </div>
    </>
  );
}
