import { redirect } from "next/navigation";

import { ServicesProposal } from "~/app/_components/client-services";
import { auth } from "~/server/auth";

/** The client's proposal for services besides the rooms, to print or save as a PDF (doc §4.15). */
export const metadata = { title: "Additional services" };

export default async function ServicesProposalPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ids?: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const { id } = await params;
  const { ids } = await searchParams;
  return <ServicesProposal salesRequestId={id} ids={ids ? ids.split(",").filter(Boolean) : undefined} />;
}
