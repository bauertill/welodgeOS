import { notFound, redirect } from "next/navigation";

import { TeamActivity } from "~/app/_components/team-activity";
import { PageHeader } from "~/app/_components/ui";
import { auth } from "~/server/auth";
import { db } from "~/server/db";

export const metadata = { title: "Activity" };

/** Who does what (doc §2.15): for admins only — the owner and the two managers today. */
export default async function ActivityPage() {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const me = await db.user.findUnique({ where: { id: session.user.id }, select: { admin: true } });
  if (!me?.admin) notFound();

  return (
    <>
      <PageHeader title="Activity" subtitle="Who did what in OS, and when — only admins see this page." back={{ href: "/team", label: "Team" }} />
      <TeamActivity />
    </>
  );
}
