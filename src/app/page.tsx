import { redirect } from "next/navigation";

/**
 * The front page opens Events (the owner 2026-12-03: the dashboard is hidden while it is reworked —
 * "it's in the way, we will come back to it"). The dashboard itself still answers at /dashboard.
 */
export default function Home() {
  redirect("/events");
}
