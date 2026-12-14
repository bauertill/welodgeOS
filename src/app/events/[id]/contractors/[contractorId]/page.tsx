import { notFound, redirect } from "next/navigation";

import { HistorySection } from "~/app/_components/activity-log";
import { ContractorFiles, ContractorQuotes } from "~/app/_components/contractor-quotes";
import { ClientEmails } from "~/app/_components/client-emails";
import { ContractorAside } from "~/app/_components/contractors";
import { EventTabs } from "~/app/_components/event-tabs";
import { PropertyContracts } from "~/app/_components/finance";
import { RelatedTasks } from "~/app/_components/tasks";
import { Card, PageHeader } from "~/app/_components/ui";
import { UpdateThread } from "~/app/_components/update-thread";
import { contractorHref, contractorWhat } from "~/lib/contractors";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

export const metadata = { title: "Contractor" };

/**
 * One contractor, on its event's Contractors tab (doc §3.11), laid out as a provider's page
 * (2026-12-14): meeting notes and updates, emails, quotes, contracts, tasks and files on the left;
 * its contacts, the properties it serves and its details on the right, edited in a popup.
 */
export default async function ContractorPage({ params }: { params: Promise<{ id: string; contractorId: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const { id, contractorId } = await params;
  const contractor = await api.contractor.byId({ id: contractorId });
  if (!contractor) notFound();
  if (contractor.eventId !== id) redirect(contractorHref(contractor.eventId, contractor.id));
  const section = "text-ink-900 mb-3 text-[15px] font-medium";

  return (
    <>
      <PageHeader back={{ href: `/events/${id}/contractors`, label: `${contractor.event.name} · Contractors` }} title={contractor.name} subtitle={`${contractorWhat(contractor)} · ${contractor.event.name}`} />
      <EventTabs eventId={id} />
      {/* Laid out as a provider's page (the owner, 2026-12-14: "like property or client page so that we can
          see the recent email exchanges or updates meeting summary or leave comments"): what we hear
          and write first, on the left; who they are, on the right. */}
      <div className="grid items-start gap-5 lg:grid-cols-3">
        <div className="min-w-0 space-y-5 lg:col-span-2">
          <Card>
            <h2 className="text-ink-900 text-[15px] font-medium">Meeting notes and updates</h2>
            <p className="text-ink-500 mt-0.5 mb-3 text-xs font-light">A note, meeting feedback or a call summary — and anyone can reply underneath to comment.</p>
            <UpdateThread contractorId={contractor.id} />
          </Card>
          <Card>
            <h2 className={section}>Emails</h2>
            <ClientEmails contractorId={contractor.id} contacts={contractor.contacts} />
          </Card>
          <Card>
            <h2 className={section}>Quotes</h2>
            <ContractorQuotes contractorId={contractor.id} />
          </Card>
          <Card>
            <h2 className={section}>Contracts and payments</h2>
            <PropertyContracts contractorId={contractor.id} events={[contractor.event]} />
          </Card>
          <Card>
            <h2 className={section}>Tasks</h2>
            <RelatedTasks preset={{ contractorId: contractor.id, eventId: contractor.eventId }} />
          </Card>
          <Card>
            <h2 className={section}>Files and links</h2>
            <ContractorFiles contractorId={contractor.id} />
          </Card>
          <HistorySection entity="Contractor" entityId={contractor.id} />
        </div>
        <ContractorAside contractor={contractor} />
      </div>
    </>
  );
}
