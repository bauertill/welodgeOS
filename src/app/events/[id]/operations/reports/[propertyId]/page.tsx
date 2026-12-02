import { redirect } from "next/navigation";

import { InspectionReport } from "~/app/_components/inspection-report";
import { auth } from "~/server/auth";

export const metadata = { title: "Inspection report" };

/** §6.10 — a property's inspection report at an event: every room, what was found, what is being done. */
export default async function PropertyInspectionReportPage({ params }: { params: Promise<{ id: string; propertyId: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const { id, propertyId } = await params;
  return <InspectionReport eventId={id} propertyId={propertyId} />;
}
