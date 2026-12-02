import { notFound, redirect } from "next/navigation";

import { ClientEmails } from "~/app/_components/client-emails";
import { ProviderAside } from "~/app/_components/provider-page";
import { SiteVisitList } from "~/app/_components/site-visits";
import { Card, PageHeader } from "~/app/_components/ui";
import { UpdateThread } from "~/app/_components/update-thread";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

export const metadata = { title: "Provider" };

/**
 * A provider's page (doc §3.9; laid out again 2026-12-02, the owner: "meeting notes, updates,
 * these should be at the top, maybe the contact card on the right and the properties below
 * it"): on the left, meeting notes and updates first — what the provider tells us about all its
 * properties — then site visits and emails; on the right, its contacts, its properties and its
 * details.
 */
export default async function ProviderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ back?: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const { id } = await params;
  const provider = await api.provider.byId({ id });
  if (!provider) notFound();
  // Back to the event it was opened from — or, a provider belonging to an event, that event's Providers tab.
  const { back } = await searchParams;
  const fromEvent = back && /^\/events\/[A-Za-z0-9]+(\/providers)?$/.test(back) ? back : undefined;
  const events = [...new Map(provider.properties.flatMap((property) => property.scoutingEntries.map((entry) => [entry.event.id, entry.event.name] as const)))];
  const backLink = fromEvent
    ? { href: fromEvent, label: "Back to the event's providers" }
    : events.length > 0
      ? { href: `/events/${events[0]![0]}/providers`, label: `${events[0]![1]} · Providers` }
      : { href: "/providers", label: "All providers" };

  return (
    <>
      <PageHeader
        back={backLink}
        title={provider.name}
        subtitle={[`${provider.properties.length} ${provider.properties.length === 1 ? "property" : "properties"}`, events.map(([, name]) => name).join(", ")].filter(Boolean).join(" · ")}
      />
      <div className="grid items-start gap-5 lg:grid-cols-3">
        <div className="min-w-0 space-y-5 lg:col-span-2">
          {/* What the provider tells us about all its properties — meetings, calls, news (doc §2.6). */}
          <Card>
            <h2 className="text-ink-900 text-[15px] font-medium">Meeting notes and updates</h2>
            <p className="text-ink-500 mt-0.5 mb-3 text-xs font-light">
              For what {provider.name} tells us that is not about one property — a meeting, a call, general feedback. They show on each of its properties too.
            </p>
            <UpdateThread providerId={provider.id} />
          </Card>
          <Card>
            <h2 className="text-ink-900 mb-3 text-[15px] font-medium">Site visits</h2>
            <SiteVisitList providerId={provider.id} />
          </Card>
          {/* Every email the team has with its people and its properties', from connected Gmail (§3.9, 2026-12-01). */}
          <Card>
            <h2 className="text-ink-900 mb-3 text-[15px] font-medium">Emails</h2>
            <ClientEmails providerId={provider.id} />
          </Card>
        </div>
        <ProviderAside provider={provider} backTo={fromEvent} />
      </div>
    </>
  );
}
