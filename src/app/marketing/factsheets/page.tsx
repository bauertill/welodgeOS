import { redirect } from "next/navigation";

import { MarketingFactsheets } from "~/app/_components/marketing";
import { PageHeader } from "~/app/_components/ui";
import { auth } from "~/server/auth";

export const metadata = { title: "Factsheets" };

/** Marketing › Factsheets (doc §2.14). */
export default async function FactsheetsPage() {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  return (
    <>
      <PageHeader
        title="Factsheets"
        subtitle="Pages for guests — photos, rooms, what's included and getting around, never a rate. A property can have several: a general one, and one per client with its own photos and places."
      />
      <MarketingFactsheets />
    </>
  );
}
