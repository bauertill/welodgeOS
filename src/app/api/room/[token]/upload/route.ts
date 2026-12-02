import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";

import { pageWindow } from "~/lib/guest-room";
import { db } from "~/server/db";
import { filesConfigured, STORED_FILE_PREFIX } from "~/server/files";

/** Up to 15 MB a photo — a phone's picture of what is wrong. */
const MAX_GUEST_PHOTO = 15 * 1024 * 1024;

/**
 * Guests upload a photo of a problem from their room page (doc §6.11): no sign-in, only while their
 * link is open, only pictures, only under their stay's own place in the store.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const stay = await db.roomingStay.findUnique({ where: { guestToken: token }, select: { id: true, checkIn: true, checkOut: true, removedAt: true, salesRequest: { select: { event: { select: { timeZone: true } } } } } });
  if (!stay || stay.removedAt || pageWindow(stay, undefined, stay.salesRequest.event?.timeZone).state !== "open") return NextResponse.json({ error: "This page is not open right now." }, { status: 404 });
  if (!filesConfigured()) return NextResponse.json({ error: "Photo uploads are not set up on this site." }, { status: 503 });
  const body = (await request.json()) as HandleUploadBody;
  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!pathname.startsWith(`${STORED_FILE_PREFIX}guests/${stay.id}/`)) throw new Error("That is not a place for uploads.");
        return { maximumSizeInBytes: MAX_GUEST_PHOTO, addRandomSuffix: true, allowedContentTypes: ["image/*"] };
      },
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The upload could not start." }, { status: 400 });
  }
}
