import { notFound, redirect } from "next/navigation";

import { SalesRequestView } from "~/app/_components/sales-requests";
import { PageHeader } from "~/app/_components/ui";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

export default async function SalesRequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/signin");

  const { id } = await params;
  const request = await api.sales.byId({ id });
  if (!request) notFound();
  // Opened from Operations' Rooming lists view (the owner 2026-11-30): "back" goes there.
  const { from } = await searchParams;
  const back = from === "rooming" && request.event ? { href: `/events/${request.event.id}/operations/rooming`, label: `${request.event.name} · Rooming lists` } : { href: "/sales", label: "Sales requests" };

  return (
    <>
      <PageHeader
        back={back}
        title={request.client.name}
        subtitle={[request.event?.name ?? "No event", request.contact?.name].filter(Boolean).join(" · ")}
      />
      <SalesRequestView request={request} />
    </>
  );
}
