import { redirect } from "next/navigation";

import { ProviderList } from "~/app/_components/provider-list";
import { PageHeader } from "~/app/_components/ui";
import { auth } from "~/server/auth";

export const metadata = { title: "Providers" };

export default async function ProvidersPage() {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  return (
    <>
      <PageHeader
        title="Providers"
        subtitle="The landlords, chains and groups our properties belong to — each with its contacts, contracting details, site visits and updates, and every property it has with us."
      />
      <ProviderList />
    </>
  );
}
