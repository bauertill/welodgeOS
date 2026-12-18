import type { Prisma } from "generated/prisma";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { isDropboxFolder, isLink, photoSrc } from "~/lib/media";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { logAudit } from "~/server/audit";
import { deleteStored, propertyPhotoPrefix, storedFile } from "~/server/files";
import { closeGetMediaTasks } from "~/server/get-media";

const MAX_PHOTOS = 60;
const link = z.string().trim().max(2000);

/**
 * A property's media (doc §3.10, Media): the YouTube video, the Dropbox folder
 * with all the team's photos, and the photos picked from it for clients —
 * Dropbox links or uploaded to the site's file store (2026-12-01), in order,
 * the first the cover, each perhaps a room category's.
 */

/** An uploaded photo's address on the site, with its name on the end (which also tells a video). */
const uploadedUrl = (id: string, name: string) => `/api/photos/${id}/${encodeURIComponent(name)}`;
/**
 * New photos join the rate cards the property is already on, at the end of each card's own pick
 * (the owner, 2026-12-18: "I've added an image but it's not showing on the rate card"). A card
 * keeps the photos chosen for it; one added since was left off until ticked on the card. Taking one
 * off a card stays the card's choice. A card with no pick of its own shows the property's first six.
 */
async function addToCards(tx: Prisma.TransactionClient, propertyId: string, photoIds: string[]) {
  if (!photoIds.length) return;
  const entries = await tx.rateCardProperty.findMany({
    where: { propertyId, photos: { some: {} } },
    select: { id: true, photos: { select: { position: true } } },
  });
  for (const entry of entries) {
    const start = entry.photos.reduce((max, photo) => Math.max(max, photo.position + 1), 0);
    await tx.rateCardPhoto.createMany({ data: photoIds.map((photoId, index) => ({ rateCardPropertyId: entry.id, photoId, position: start + index })), skipDuplicates: true });
  }
}

export const mediaRouter = createTRPCRouter({
  forProperty: protectedProcedure.input(z.object({ propertyId: z.string() })).query(async ({ ctx, input }) => {
    const property = await ctx.db.property.findUnique({
      where: { id: input.propertyId },
      select: {
        videoUrl: true,
        photosUrl: true,
        categories: { select: { id: true, name: true }, orderBy: { sortOrder: "asc" } },
        photos: { orderBy: [{ position: "asc" }, { createdAt: "asc" }], include: { category: { select: { name: true } } } },
      },
    });
    if (!property) throw new TRPCError({ code: "NOT_FOUND", message: "This property no longer exists." });
    return {
      videoUrl: property.videoUrl,
      photosUrl: property.photosUrl,
      categories: property.categories,
      photos: property.photos.map((photo) => ({
        id: photo.id,
        url: photo.url,
        src: photoSrc(photo.url),
        uploaded: Boolean(photo.pathname),
        name: photo.name,
        caption: photo.caption,
        categoryId: photo.categoryId,
        categoryName: photo.category?.name ?? null,
      })),
    };
  }),

  setLinks: protectedProcedure
    .input(z.object({ propertyId: z.string(), videoUrl: link, photosUrl: link }))
    .mutation(async ({ ctx, input }) => {
      for (const value of [input.videoUrl, input.photosUrl]) {
        if (value && !isLink(value)) throw new TRPCError({ code: "BAD_REQUEST", message: "That does not look like a link — it should start with https://" });
      }
      const before = await ctx.db.property.findUniqueOrThrow({ where: { id: input.propertyId }, select: { videoUrl: true, photosUrl: true } });
      await ctx.db.property.update({ where: { id: input.propertyId }, data: { videoUrl: input.videoUrl || null, photosUrl: input.photosUrl || null } });
      const changed = [
        (before.videoUrl ?? "") !== input.videoUrl ? "video" : null,
        (before.photosUrl ?? "") !== input.photosUrl ? "photos folder" : null,
      ].filter(Boolean);
      if (changed.length) await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.propertyId, summary: `Media: ${changed.join(" and ")} link changed` });
      await closeGetMediaTasks(ctx.db, { propertyId: input.propertyId, actorId: ctx.session.user.id });
      return { ok: true };
    }),

  addPhotos: protectedProcedure
    .input(z.object({ propertyId: z.string(), photos: z.array(z.object({ url: link, name: z.string().max(300).optional() })).min(1).max(MAX_PHOTOS) }))
    .mutation(async ({ ctx, input }) => {
      const photos = input.photos.filter((photo) => photo.url);
      for (const photo of photos) {
        if (!isLink(photo.url)) throw new TRPCError({ code: "BAD_REQUEST", message: "Each photo or video needs its own link, starting with https://" });
        if (isDropboxFolder(photo.url)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "That is a link to a folder — use Copy link on the photo itself, or put the folder under Photos folder." });
        }
      }
      return ctx.db.$transaction(async (tx) => {
        const existing = await tx.propertyPhoto.findMany({ where: { propertyId: input.propertyId }, select: { url: true, position: true } });
        const have = new Set(existing.map((photo) => photo.url));
        const fresh = photos.filter((photo, index) => !have.has(photo.url) && photos.findIndex((other) => other.url === photo.url) === index);
        if (existing.length + fresh.length > MAX_PHOTOS) {
          throw new TRPCError({ code: "BAD_REQUEST", message: `Up to ${MAX_PHOTOS} photos per property — pick the best ones; the rest stay in the Dropbox folder.` });
        }
        const start = existing.reduce((max, photo) => Math.max(max, photo.position + 1), 0);
        const made = await tx.propertyPhoto.createManyAndReturn({
          select: { id: true },
          data: fresh.map((photo, index) => ({
            propertyId: input.propertyId,
            url: photo.url,
            name: photo.name?.trim() || null,
            position: start + index,
            addedById: ctx.session.user.id,
          })),
        });
        await addToCards(
          tx,
          input.propertyId,
          made.map((photo) => photo.id),
        );
        if (fresh.length) {
          await logAudit(tx, { actorId: ctx.session.user.id, entity: "Property", entityId: input.propertyId, summary: `Media: ${fresh.length} ${fresh.length === 1 ? "photo or video" : "photos and videos"} added for clients` });
          await closeGetMediaTasks(tx, { propertyId: input.propertyId, actorId: ctx.session.user.id });
        }
        return { added: fresh.length, skipped: photos.length - fresh.length };
      });
    }),

  /**
   * Photos and videos dropped or chosen from the computer (the owner, 2026-12-01): the browser
   * has put them in the store under the property's place; they are recorded here, after the
   * ones already picked, each checked to have arrived.
   */
  addUploads: protectedProcedure
    .input(z.object({ propertyId: z.string(), files: z.array(z.object({ pathname: z.string().max(1000), name: z.string().trim().min(1).max(300) })).min(1).max(MAX_PHOTOS) }))
    .mutation(async ({ ctx, input }) => {
      for (const file of input.files) {
        if (!file.pathname.startsWith(propertyPhotoPrefix(input.propertyId))) throw new TRPCError({ code: "BAD_REQUEST", message: "That file is not this property's upload." });
        if (!(await storedFile(file.pathname))) throw new TRPCError({ code: "BAD_REQUEST", message: `${file.name} did not arrive — try uploading it again.` });
      }
      return ctx.db.$transaction(async (tx) => {
        const existing = await tx.propertyPhoto.findMany({ where: { propertyId: input.propertyId }, select: { pathname: true, position: true } });
        const have = new Set(existing.map((photo) => photo.pathname));
        const fresh = input.files.filter((file) => !have.has(file.pathname));
        if (existing.length + fresh.length > MAX_PHOTOS) {
          throw new TRPCError({ code: "BAD_REQUEST", message: `Up to ${MAX_PHOTOS} photos per property — pick the best ones.` });
        }
        let position = existing.reduce((max, photo) => Math.max(max, photo.position + 1), 0);
        const made: string[] = [];
        for (const file of fresh) {
          const photo = await tx.propertyPhoto.create({
            data: { propertyId: input.propertyId, url: "", pathname: file.pathname, name: file.name, position: position++, addedById: ctx.session.user.id },
          });
          await tx.propertyPhoto.update({ where: { id: photo.id }, data: { url: uploadedUrl(photo.id, file.name) } });
          made.push(photo.id);
        }
        await addToCards(tx, input.propertyId, made);
        if (fresh.length) {
          await logAudit(tx, { actorId: ctx.session.user.id, entity: "Property", entityId: input.propertyId, summary: `Media: ${fresh.length} ${fresh.length === 1 ? "photo or video" : "photos and videos"} uploaded for clients` });
          await closeGetMediaTasks(tx, { propertyId: input.propertyId, actorId: ctx.session.user.id });
        }
        return { added: fresh.length };
      });
    }),

  /** Put the photos in this order — what dragging them around the tab does. */
  reorderPhotos: protectedProcedure
    .input(z.object({ propertyId: z.string(), ids: z.array(z.string()).max(200) }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.$transaction(async (tx) => {
        const current = (await tx.propertyPhoto.findMany({ where: { propertyId: input.propertyId }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true } })).map(
          (one) => one.id,
        );
        // Photos added meanwhile by someone else keep their place at the end.
        const order = [...input.ids.filter((id) => current.includes(id)), ...current.filter((id) => !input.ids.includes(id))];
        for (const [position, id] of order.entries()) await tx.propertyPhoto.update({ where: { id }, data: { position } });
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.propertyId, summary: "Photos put in a new order" });
      return { ok: true };
    }),

  updatePhoto: protectedProcedure
    .input(z.object({ id: z.string(), caption: z.string().trim().max(300), categoryId: z.string().nullable() }))
    .mutation(async ({ ctx, input }) => {
      const photo = await ctx.db.propertyPhoto.findUniqueOrThrow({ where: { id: input.id }, select: { propertyId: true, caption: true, categoryId: true, category: { select: { name: true } } } });
      if (input.categoryId) {
        const own = await ctx.db.roomCategory.count({ where: { id: input.categoryId, propertyId: photo.propertyId } });
        if (!own) throw new TRPCError({ code: "BAD_REQUEST", message: "That room category is not this property's." });
      }
      const after = await ctx.db.propertyPhoto.update({ where: { id: input.id }, data: { caption: input.caption || null, categoryId: input.categoryId }, select: { caption: true, category: { select: { name: true } } } });
      const changes = [
        (photo.caption ?? "") !== (after.caption ?? "") ? `Caption: ${photo.caption ?? "—"} → ${after.caption ?? "—"}` : null,
        photo.categoryId !== input.categoryId ? `Room type: ${photo.category?.name ?? "—"} → ${after.category?.name ?? "—"}` : null,
      ].filter(Boolean);
      if (changes.length) await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: photo.propertyId, summary: "Photo details changed", changes: changes.join("\n") });
      return { ok: true };
    }),

  /** Move a photo to the front (the cover), or one place earlier or later. */
  movePhoto: protectedProcedure
    .input(z.object({ id: z.string(), to: z.enum(["cover", "earlier", "later"]) }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.$transaction(async (tx) => {
        const photo = await tx.propertyPhoto.findUniqueOrThrow({ where: { id: input.id }, select: { propertyId: true } });
        const order = (await tx.propertyPhoto.findMany({ where: { propertyId: photo.propertyId }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true } })).map(
          (one) => one.id,
        );
        const at = order.indexOf(input.id);
        order.splice(at, 1);
        const target = input.to === "cover" ? 0 : input.to === "earlier" ? Math.max(0, at - 1) : Math.min(order.length, at + 1);
        order.splice(target, 0, input.id);
        for (const [position, id] of order.entries()) await tx.propertyPhoto.update({ where: { id }, data: { position } });
        await logAudit(tx, { actorId: ctx.session.user.id, entity: "Property", entityId: photo.propertyId, summary: input.to === "cover" ? "Cover photo changed" : `A photo moved ${input.to}` });
      });
      return { ok: true };
    }),

  removePhoto: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const photo = await ctx.db.propertyPhoto.delete({ where: { id: input.id }, select: { propertyId: true, name: true, pathname: true } });
    // An uploaded one has no other home: it leaves the store too.
    if (photo.pathname) await deleteStored([photo.pathname]);
    await logAudit(ctx.db, {
      actorId: ctx.session.user.id,
      entity: "Property",
      entityId: photo.propertyId,
      summary: `Media: photo removed${photo.name ? ` (${photo.name})` : ""} — also off any rate card showing it${photo.pathname ? ", and deleted from the file store" : ""}`,
    });
    return { ok: true };
  }),
});
