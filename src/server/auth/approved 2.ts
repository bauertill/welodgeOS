import { db } from "~/server/db";

/**
 * Who may sign in (doc §2.5, the owner 2026-12-03): anyone with a @welodge.net address, and
 * anyone else only while their address is on the approved list on the Team page.
 */
export const TEAM_DOMAIN = "welodge.net";

export const normaliseEmail = (email: string) => email.trim().toLowerCase();

export const isTeamAddress = (email: string) => normaliseEmail(email).endsWith(`@${TEAM_DOMAIN}`);

export async function maySignIn(email: string | null | undefined) {
  if (!email) return false;
  // Removed from the team by an admin (2026-12-07): not even a @welodge.net address gets in.
  const removed = await db.user.findFirst({ where: { email: { equals: normaliseEmail(email), mode: "insensitive" }, removedAt: { not: null } }, select: { id: true } });
  if (removed) return false;
  if (isTeamAddress(email)) return true;
  const approved = await db.approvedSignIn.findUnique({ where: { email: normaliseEmail(email) }, select: { id: true } });
  return Boolean(approved);
}
