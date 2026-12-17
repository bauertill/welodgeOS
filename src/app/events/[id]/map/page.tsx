import { redirect } from "next/navigation";

/**
 * A short address straight to an event's map, for the team's bookmarks (the owner, 2026-12-17:
 * "they have a hyperlink bookmark straight to the Google map. Could we do something similar").
 */
export default async function EventMapPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/events/${id}?view=map`);
}
