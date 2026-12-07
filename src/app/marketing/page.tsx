import { redirect } from "next/navigation";

import { Marketing } from "~/app/_components/marketing";
import { PageHeader } from "~/app/_components/ui";
import { auth } from "~/server/auth";

export const metadata = { title: "Marketing" };

/** Marketing (doc §2.12): the factsheets and the videos, in one place. */
export default async function MarketingPage() {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  return (
    <>
      <PageHeader title="Marketing" subtitle="Factsheets and videos for guests and clients — find them, share them, make new ones." />
      <Marketing />
    </>
  );
}
