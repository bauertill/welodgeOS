import { notFound, redirect } from "next/navigation";

import { ClientEmails } from "~/app/_components/client-emails";
import { ProviderForm } from "~/app/_components/provider-form";
import { SiteVisitList } from "~/app/_components/site-visits";
import { Card, PageHeader } from "~/app/_components/ui";
import { UpdateThread } from "~/app/_components/update-thread";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

export const metadata = { title: "Provider" };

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
  // Opened from an event (doc §3.9), "back" returns to it — only an event page is
  // accepted; otherwise to the Providers page.
  const { back } = await searchParams;
  const backTo = back && /^\/events\/[A-Za-z0-9]+$/.test(back) ? back : undefined;

  return (
    <>
      <PageHeader
        back={backTo ? { href: backTo, label: "Back to the event" } : { href: "/providers", label: "All providers" }}
        title={provider.name}
        subtitle={`${provider.properties.length} ${provider.properties.length === 1 ? "property" : "properties"}`}
      />
      <ProviderForm provider={provider} backTo={backTo} />
      {/* The chain's own updates — shown on each of its properties too — and theirs (doc §2.6). */}
      <Card className="mt-8">
        <h2 className="text-ink-900 mb-3 text-[15px] font-medium">Site visits</h2>
        <SiteVisitList providerId={provider.id} />
      </Card>
      <Card className="mt-8">
        <h2 className="text-ink-900 mb-3 text-[15px] font-medium">Updates</h2>
        <UpdateThread providerId={provider.id} />
      </Card>
      {/* Every email the team has with its people and its properties', from connected Gmail (§3.9, 2026-12-01). */}
      <Card className="mt-8">
        <h2 className="text-ink-900 mb-3 text-[15px] font-medium">Emails</h2>
        <ClientEmails providerId={provider.id} />
      </Card>
    </>
  );
}
