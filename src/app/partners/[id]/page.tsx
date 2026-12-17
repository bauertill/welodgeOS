import { notFound, redirect } from "next/navigation";

import { partnerHref } from "~/lib/partners";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

/** Links to a partner (an email, a task, an update) open it on its event (doc §3.15). */
export default async function PartnerRedirect({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const { id } = await params;
  const partner = await api.partner.byId({ id });
  if (!partner) notFound();
  redirect(partnerHref(partner.eventId, partner.id));
}
