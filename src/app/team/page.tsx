import Link from "next/link";
import { redirect } from "next/navigation";

import { ApprovedSignIns } from "~/app/_components/approved-sign-ins";
import { TeamDirectory } from "~/app/_components/team-directory";
import { TeamTags } from "~/app/_components/team-tags";
import { PageHeader } from "~/app/_components/ui";
import { auth } from "~/server/auth";
import { db } from "~/server/db";

export const metadata = { title: "Team" };

export default async function TeamPage() {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  // Activity — who does what — is for admins only (doc §2.15).
  const me = await db.user.findUnique({ where: { id: session.user.id }, select: { admin: true } });

  return (
    <>
      <PageHeader
        title="Team"
        subtitle="Everyone at We Lodge and how to reach them."
        action={
          <div className="flex flex-wrap gap-2">
            {me?.admin && (
              <Link href="/team/activity" className="bg-brand-700 rounded-full px-5 py-2.5 text-[13px] text-white hover:opacity-90">
                Activity — who does what
              </Link>
            )}
            <Link
              href="/team/profile"
              className="border-ink-200 text-ink-700 hover:bg-ink-50 rounded-full border bg-white px-5 py-2.5 text-[13px] font-light"
            >
              Edit my profile
            </Link>
          </div>
        }
      />
      <TeamTags />
      <TeamDirectory myId={session.user.id} />
      <ApprovedSignIns />
    </>
  );
}
