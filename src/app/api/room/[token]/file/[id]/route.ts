import { get } from "@vercel/blob";
import { NextResponse } from "next/server";

import { pageWindow } from "~/lib/guest-room";
import { db } from "~/server/db";

/**
 * A photo on a guests' room page (doc §6.11) — the inspection's photos, its known defects', and the
 * guests' own — opened through their link while it is open. Nothing else in the store opens here.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params;
  const stay = await db.roomingStay.findUnique({ where: { guestToken: token }, select: { id: true, slotId: true, checkIn: true, checkOut: true, removedAt: true, salesRequest: { select: { eventId: true, event: { select: { timeZone: true } } } } } });
  if (!stay || stay.removedAt || !stay.salesRequest.eventId || pageWindow(stay, undefined, stay.salesRequest.event?.timeZone).state !== "open") return NextResponse.json({ error: "Not shared." }, { status: 404 });
  const eventId = stay.salesRequest.eventId;
  const needle = `/api/files/stored/${id}/`;
  const [photo, defects] = await Promise.all([
    db.inspectionPhoto.findFirst({ where: { url: { startsWith: needle }, inspection: { eventId, slotId: stay.slotId } }, select: { id: true } }),
    db.defect.findMany({ where: { eventId, slotId: stay.slotId }, select: { photos: true } }),
  ]);
  const onDefect = defects.some((defect) => JSON.stringify(defect.photos).includes(needle));
  const file = await db.storedFile.findUnique({ where: { id } });
  if (!file) return NextResponse.json({ error: "That photo is no longer there." }, { status: 404 });
  // The guests' own photo, uploaded and not sent yet, opens too.
  const theirs = file.pathname.startsWith(`uploads/guests/${stay.id}/`);
  if (!photo && !onDefect && !theirs) return NextResponse.json({ error: "Not shared." }, { status: 404 });
  const stored = await get(file.pathname, { access: "private" });
  if (!stored || stored.statusCode !== 200) return NextResponse.json({ error: "That photo is no longer there." }, { status: 404 });
  const type = stored.blob.contentType || file.contentType || "application/octet-stream";
  if (!type.startsWith("image/")) return NextResponse.json({ error: "Not shared." }, { status: 404 });
  return new Response(stored.stream, { headers: { "Content-Type": type, "Content-Length": String(stored.blob.size), "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" } });
}
