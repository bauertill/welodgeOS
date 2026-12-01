import { get } from "@vercel/blob";
import { NextResponse } from "next/server";

import { db } from "~/server/db";

/**
 * A property's photo or video for clients that was uploaded to us rather than
 * picked from Dropbox (doc §3.10, Media). Open without signing in, like a
 * Dropbox link: rate cards and guests' pages show it. The store is private, so
 * this streams it; only photos still on a property are served, by their id.
 * The name on the end of the address is only for reading (and tells a video).
 * A video is served in parts when the browser asks, so it plays on phones.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const photo = await db.propertyPhoto.findUnique({ where: { id }, select: { pathname: true, name: true } });
  if (!photo?.pathname) return NextResponse.json({ error: "That photo is no longer there." }, { status: 404 });
  // A part of the file when the browser asks for one — how phones play a video.
  const range = request.headers.get("range");
  const stored = await get(photo.pathname, { access: "private", ...(range ? { headers: { range } } : {}) });
  if (!stored || stored.statusCode !== 200) return NextResponse.json({ error: "That photo is no longer in the store." }, { status: 404 });
  const part = stored.headers.get("content-range");
  return new Response(stored.stream, {
    status: part ? 206 : 200,
    headers: {
      ...(part ? { "Content-Range": part } : {}),
      "Accept-Ranges": "bytes",
      "Content-Type": stored.blob.contentType || "application/octet-stream",
      "Content-Length": String(stored.blob.size),
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(photo.name ?? "photo")}`,
      "X-Content-Type-Options": "nosniff",
      // The file under an id never changes; a removed photo stops being served at once by the site, though a browser may keep its copy a day.
      "Cache-Control": "public, max-age=86400",
    },
  });
}
