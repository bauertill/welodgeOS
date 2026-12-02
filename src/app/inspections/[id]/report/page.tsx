import { redirect } from "next/navigation";

import { RoomInspectionReport } from "~/app/_components/room-inspection-report";
import { auth } from "~/server/auth";

export const metadata = { title: "Inspection report" };

/** One room's inspection report (doc §6.10) — the whole sheet, to read, print or send. */
export default async function RoomInspectionReportPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const { id } = await params;
  return <RoomInspectionReport id={id} />;
}
