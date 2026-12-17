import { notFound, redirect } from "next/navigation";

import { PresidentsBriefingView } from "~/app/_components/presidents-briefing";
import { PageHeader } from "~/app/_components/ui";
import { auth } from "~/server/auth";
import { db } from "~/server/db";

export const metadata = { title: "President's Briefing" };

/** The President's Briefing (doc §2.16): for Volki, Raphael and Brandon only — anyone else is shown nothing. */
export default async function BriefingPage() {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const me = await db.user.findUnique({ where: { id: session.user.id }, select: { briefing: true } });
  if (!me?.briefing) notFound();
  return (
    <>
      <PageHeader
        title="President's Briefing"
        subtitle="The company at a glance: every agreement and where it stands, every client and their bookings, what we sold against what we bought, the money in and out, what needs attention, and the risks. Seen only by Volki, Raphael and Brandon."
      />
      <PresidentsBriefingView />
    </>
  );
}
