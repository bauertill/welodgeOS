import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";

import { auth } from "~/server/auth";
import { db } from "~/server/db";
import { filesConfigured, MAX_FILE_BYTES, PHOTO_PAYLOAD, propertyPhotoPrefix, STORE, STORED_FILE_PREFIX, taskFilePrefix } from "~/server/files";

/**
 * Lets the browser upload a file straight to the private file store (doc
 * §2.8): only for someone signed in, only under an existing task's own place,
 * and no larger than the limit. Or, for a record's document field, under
 * uploads/ (recorded afterwards by files.record). Or a property's photo for
 * clients, under that property's place (recorded by media.addUploads). The file is recorded on the task afterwards
 * (task.addFile), which checks it arrived.
 */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!filesConfigured()) return NextResponse.json({ error: "File uploads are not set up on this site." }, { status: 503 });
  const body = (await request.json()) as HandleUploadBody;
  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        // A document for a record's file field (a quotation, a contract, a
        // payment, an update) — anyone signed in, under uploads/ only.
        if (clientPayload === STORE) {
          if (!pathname.startsWith(STORED_FILE_PREFIX)) throw new Error("That is not a place for uploads.");
          return { maximumSizeInBytes: MAX_FILE_BYTES, addRandomSuffix: true };
        }
        // A property's photo or video for clients (§3.10, Media) — under that property's own place, pictures and videos only.
        if (clientPayload?.startsWith(PHOTO_PAYLOAD)) {
          const propertyId = clientPayload.slice(PHOTO_PAYLOAD.length);
          const property = propertyId ? await db.property.findUnique({ where: { id: propertyId }, select: { id: true } }) : null;
          if (!property || !pathname.startsWith(propertyPhotoPrefix(property.id))) throw new Error("That property was not found.");
          return { maximumSizeInBytes: MAX_FILE_BYTES, addRandomSuffix: true, allowedContentTypes: ["image/*", "video/*"] };
        }
        const taskId = clientPayload ?? "";
        const task = taskId ? await db.task.findUnique({ where: { id: taskId }, select: { id: true, private: true, createdById: true } }) : null;
        if (!task || (task.private && task.createdById !== session.user.id) || !pathname.startsWith(taskFilePrefix(task.id))) throw new Error("That task was not found.");
        return { maximumSizeInBytes: MAX_FILE_BYTES, addRandomSuffix: true };
      },
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The upload could not start." }, { status: 400 });
  }
}
