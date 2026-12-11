import { redirect } from "next/navigation";

/**
 * The reports list became part of Pre-Inspections (Ami, 2026-12-11: "we can check reports easily on
 * the pre-inspection tab"): each property there has its Report link. Old links land there.
 */
export default async function EventInspectionReportsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/events/${id}/operations/rooms`);
}
