import { randomBytes } from "crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { Prisma, PrismaClient } from "generated/prisma";

import { env } from "~/env";
import { factsheetContent, resolveFactsheet, type FactsheetBase, type FactsheetContent } from "~/lib/factsheet";
import { isVideo, photoSrc } from "~/lib/media";
import { distanceKm, measuredPlaces } from "~/lib/scouting";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "~/server/api/trpc";
import { legsForMode } from "~/server/api/routers/travel";
import { logAudit } from "~/server/audit";

/** How many places "Getting around" lists: the nearest few. */
const NEARBY = 4;

const number = (value: number) => String(value).replace(".", ",");

/**
 * What OS knows for a property's factsheet (doc §3.10), read fresh: its photos
 * in the Media tab's order (photos only — a video does not print), room types,
 * amenities and details, and the nearest of the chosen event's places with the
 * drive from Google, asked each time and never stored. Never a rate, a
 * contact, a note or a client.
 */
async function loadFactsheet(
  db: PrismaClient,
  sheet: { propertyId: string; eventId: string | null; content: Prisma.JsonValue },
  /** The event to measure from — the editor's choice before it is saved; else the saved one, else its latest. */
  eventId?: string | null,
) {
  const property = await db.property.findUnique({
    where: { id: sheet.propertyId },
    select: {
      id: true,
      name: true,
      type: true,
      stars: true,
      address: true,
      area: true,
      city: true,
      latitude: true,
      longitude: true,
      totalRooms: true,
      checkInTime: true,
      checkOutTime: true,
      breakfast: true,
      cleaning: true,
      laundry: true,
      gym: true,
      publicTransport: true,
      amenities: { select: { label: true }, orderBy: { sortOrder: "asc" } },
      categories: {
        orderBy: { sortOrder: "asc" },
        select: { id: true, name: true, unitCount: true, capacity: true, bedConfiguration: true, bedrooms: true, bathrooms: true, size: true },
      },
      photos: { orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true, url: true, caption: true, categoryId: true } },
      // The words the team wrote about it for clients, on its latest rate card.
      rateCards: { where: { description: { not: null } }, orderBy: { rateCard: { updatedAt: "desc" } }, take: 1, select: { description: true } },
      scoutingEntries: { select: { event: { select: { id: true, name: true, startDate: true } } } },
    },
  });
  if (!property) return null;

  const from = property.latitude !== null && property.longitude !== null ? { latitude: property.latitude, longitude: property.longitude } : null;
  const parsed = factsheetContent.safeParse(sheet.content ?? {});
  const content = parsed.success ? parsed.data : ({} as FactsheetContent);
  // Every place of the event the team can tick (2026-12-04) — a hotel from research is not one — nearest first.
  const latest = [...property.scoutingEntries].sort((a, b) => b.event.startDate.getTime() - a.event.startDate.getTime())[0]?.event.id ?? null;
  const measuredFrom = eventId !== undefined ? eventId : (sheet.eventId ?? latest);
  const all = measuredFrom
    ? await db.placeOfInterest.findMany({
        where: { eventId: measuredFrom },
        select: { id: true, name: true, category: true, latitude: true, longitude: true, stars: true, layer: { select: { measured: true } } },
      })
    : [];
  const choosable = from
    ? all
        .filter((place) => place.stars === null)
        .map((place) => ({ id: place.id, name: place.name, latitude: place.latitude, longitude: place.longitude, km: distanceKm(from, place) }))
        .sort((a, b) => a.km - b.km)
    : [];
  // The ones ticked; none ticked, the nearest few that distances are measured to (§3.7).
  const ticked = new Set(content.nearbyPlaceIds ?? []);
  const measured = new Set(measuredPlaces(all.filter((place) => place.stars === null)).map((place) => place.id));
  const places = ticked.size ? choosable.filter((place) => ticked.has(place.id)) : choosable.filter((place) => measured.has(place.id)).slice(0, NEARBY);
  const key = env.GOOGLE_MAPS_SERVER_KEY;
  const drives =
    from && key && places.length ? await legsForMode("DRIVE", from, places.map(({ latitude, longitude }) => ({ latitude, longitude })), key).catch(() => []) : [];

  const base: FactsheetBase = {
    name: property.name,
    apartments: property.type === "APARTMENT",
    stars: property.stars,
    address: [property.address, property.area].filter(Boolean).join(", ") || null,
    place: property.city,
    description: property.rateCards[0]?.description?.trim() || null,
    totalRooms: property.categories.reduce((sum, category) => sum + category.unitCount, 0) || property.totalRooms,
    facts: [
      property.checkInTime && { label: "Check-in", value: `from ${property.checkInTime}` },
      property.checkOutTime && { label: "Check-out", value: `until ${property.checkOutTime}` },
      property.breakfast && { label: "Breakfast", value: property.breakfast },
      property.cleaning && { label: "Cleaning", value: property.cleaning },
      property.laundry && { label: "Laundry", value: property.laundry },
      property.gym && { label: "Gym", value: property.gym },
      property.publicTransport && { label: "Public transport", value: property.publicTransport },
    ].filter((fact): fact is { label: string; value: string } => Boolean(fact)),
    amenities: property.amenities.map((amenity) => amenity.label),
    rooms: property.categories.map((category) => ({
      id: category.id,
      name: category.name,
      facts: [
        category.bedConfiguration,
        category.bedrooms ? `${category.bedrooms} ${category.bedrooms === 1 ? "bedroom" : "bedrooms"}` : null,
        category.bathrooms ? `${number(category.bathrooms)} ${category.bathrooms === 1 ? "bathroom" : "bathrooms"}` : null,
        category.capacity ? `Sleeps ${category.capacity}` : null,
        category.size,
      ].filter((fact): fact is string => Boolean(fact)),
    })),
    photos: property.photos
      .filter((photo) => !isVideo(photo.url))
      .map((photo) => ({ id: photo.id, src: photoSrc(photo.url), caption: photo.caption, categoryId: photo.categoryId })),
    // By road when Google answers, quickest first; else as the crow flies.
    nearby: places
      .map((place, index) => {
        const drive = drives[index];
        return { id: place.id, name: place.name, km: drive ? drive.metres / 1000 : place.km, minutes: drive ? Math.max(1, Math.round(drive.seconds / 60)) : null };
      })
      .sort((a, b) => (a.minutes ?? 0) - (b.minutes ?? 0) || a.km - b.km),
    places: choosable.map(({ id, name, km }) => ({ id, name, km })),
    mapUrl: from
      ? `https://www.google.com/maps/search/?api=1&query=${from.latitude},${from.longitude}`
      : property.address
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([property.name, property.address, property.city].filter(Boolean).join(", "))}`
        : null,
  };
  return { property, base, content };
}

const listSelect = {
  id: true,
  name: true,
  token: true,
  madeAt: true,
  updatedAt: true,
  property: { select: { id: true, name: true, city: true } },
  client: { select: { id: true, name: true } },
  event: { select: { id: true, name: true } },
  createdBy: { select: { name: true } },
} satisfies Prisma.FactsheetSelect;

async function sheetOrThrow(db: PrismaClient, id: string) {
  const sheet = await db.factsheet.findUnique({ where: { id }, select: { id: true, propertyId: true, eventId: true, content: true, token: true, madeAt: true, name: true, clientId: true } });
  if (!sheet) throw new TRPCError({ code: "NOT_FOUND", message: "This factsheet no longer exists." });
  return sheet;
}

/**
 * Factsheets for guests (doc §3.10): pages behind a link, and their PDF, made
 * from Marketing or a property's Media tab — a property can have several, one
 * per client say, each with its own words, photos and places (the owner,
 * 2026-12-07); the rest is read from the property each time, so it never goes stale.
 */
export const factsheetRouter = createTRPCRouter({
  /** Every factsheet — Marketing's list — or one property's, for its Media tab. */
  list: protectedProcedure.input(z.object({ propertyId: z.string().optional() }).default({})).query(({ ctx, input }) =>
    ctx.db.factsheet.findMany({
      where: input.propertyId ? { propertyId: input.propertyId } : {},
      orderBy: input.propertyId ? [{ createdAt: "asc" }] : [{ updatedAt: "desc" }],
      select: listSelect,
    }),
  ),

  /** The editor: the link, the events, what OS has and what the team changed. */
  get: protectedProcedure.input(z.object({ id: z.string(), eventId: z.string().optional() })).query(async ({ ctx, input }) => {
    const sheet = await sheetOrThrow(ctx.db, input.id);
    const loaded = await loadFactsheet(ctx.db, sheet, input.eventId);
    if (!loaded) throw new TRPCError({ code: "NOT_FOUND", message: "This property no longer exists." });
    const { property, base, content } = loaded;
    return {
      id: sheet.id,
      name: sheet.name,
      client: sheet.clientId ? await ctx.db.client.findUnique({ where: { id: sheet.clientId }, select: { id: true, name: true } }) : null,
      propertyId: property.id,
      token: sheet.token,
      madeAt: sheet.madeAt,
      eventId: sheet.eventId,
      events: property.scoutingEntries.map((entry) => entry.event).sort((a, b) => b.startDate.getTime() - a.startDate.getTime()),
      base,
      content,
    };
  }),

  /** Properties and clients to choose from when making one: the first few that match. */
  choices: protectedProcedure.input(z.object({ q: z.string().max(200) })).query(async ({ ctx, input }) => {
    const q = input.q.trim();
    const [properties, clients] = await Promise.all([
      ctx.db.property.findMany({
        where: q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { city: { contains: q, mode: "insensitive" } }] } : {},
        orderBy: { name: "asc" },
        take: 20,
        select: { id: true, name: true, city: true },
      }),
      ctx.db.client.findMany({
        where: q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { shortName: { contains: q, mode: "insensitive" } }] } : {},
        orderBy: { name: "asc" },
        take: 20,
        select: { id: true, name: true },
      }),
    ]);
    return { properties, clients };
  }),

  /**
   * Make a factsheet for a property — general, or for a client — starting from
   * OS's own words and photos, or as a copy of another of its factsheets.
   */
  create: protectedProcedure
    .input(z.object({ propertyId: z.string(), clientId: z.string().nullable(), name: z.string().trim().max(120), copyFromId: z.string().nullable() }))
    .mutation(async ({ ctx, input }) => {
      const property = await ctx.db.property.findUnique({ where: { id: input.propertyId }, select: { id: true } });
      if (!property) throw new TRPCError({ code: "NOT_FOUND", message: "This property no longer exists." });
      const client = input.clientId ? await ctx.db.client.findUnique({ where: { id: input.clientId }, select: { name: true } }) : null;
      if (input.clientId && !client) throw new TRPCError({ code: "NOT_FOUND", message: "That client no longer exists." });
      const from = input.copyFromId ? await sheetOrThrow(ctx.db, input.copyFromId) : null;
      if (from && from.propertyId !== input.propertyId) throw new TRPCError({ code: "BAD_REQUEST", message: "Copy a factsheet of the same property." });
      const name = input.name || (client ? `For ${client.name}` : "General");
      const sheet = await ctx.db.factsheet.create({
        data: {
          propertyId: input.propertyId,
          clientId: input.clientId,
          name,
          eventId: from?.eventId ?? null,
          content: (from?.content ?? undefined) as Prisma.InputJsonValue | undefined,
          createdById: ctx.session.user.id,
        },
        select: { id: true },
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.propertyId, summary: `Factsheet added: ${name}${from ? ` (a copy of ${from.name})` : ""}` });
      return sheet;
    }),

  /**
   * Make the link, or save the team's changes, its name and client and which
   * event's places it lists. The link stays the same once made, so one already
   * sent keeps working.
   */
  save: protectedProcedure
    .input(z.object({ id: z.string(), name: z.string().trim().min(1, "Give the factsheet a name").max(120), clientId: z.string().nullable(), eventId: z.string().nullable(), content: factsheetContent }))
    .mutation(async ({ ctx, input }) => {
      const before = await sheetOrThrow(ctx.db, input.id);
      if (input.eventId) {
        const on = await ctx.db.scoutingEntry.findFirst({ where: { propertyId: before.propertyId, eventId: input.eventId }, select: { id: true } });
        if (!on) throw new TRPCError({ code: "BAD_REQUEST", message: "This property is not on that event." });
      }
      const made = !before.token;
      const updated = await ctx.db.factsheet.update({
        where: { id: input.id },
        data: {
          ...(made ? { token: randomBytes(24).toString("base64url"), madeAt: new Date() } : {}),
          name: input.name,
          clientId: input.clientId,
          eventId: input.eventId,
          content: input.content as Prisma.InputJsonValue,
        },
        select: { token: true },
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: before.propertyId, summary: made ? `Factsheet link made: ${input.name}` : `Factsheet changed: ${input.name}` });
      return updated;
    }),

  /** Switch the link off: the page stops showing at once. Making it again gives a new link; the changes are kept. */
  switchOff: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const sheet = await sheetOrThrow(ctx.db, input.id);
    await ctx.db.factsheet.update({ where: { id: input.id }, data: { token: null, madeAt: null } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: sheet.propertyId, summary: `Factsheet link switched off: ${sheet.name}` });
    return { ok: true };
  }),

  /** Delete one: its link stops working at once. */
  remove: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const sheet = await sheetOrThrow(ctx.db, input.id);
    await ctx.db.factsheet.delete({ where: { id: input.id } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: sheet.propertyId, summary: `Factsheet deleted: ${sheet.name}` });
    return { ok: true };
  }),

  /**
   * Marketing's videos: every video on a property's Media tab — uploaded or
   * from Dropbox — and each property's YouTube video, newest first.
   */
  videos: protectedProcedure.query(async ({ ctx }) => {
    const [files, tubes] = await Promise.all([
      ctx.db.propertyPhoto.findMany({
        orderBy: { createdAt: "desc" },
        select: { id: true, url: true, name: true, caption: true, createdAt: true, property: { select: { id: true, name: true, city: true } } },
      }),
      ctx.db.property.findMany({ where: { videoUrl: { not: null } }, orderBy: { updatedAt: "desc" }, select: { id: true, name: true, city: true, videoUrl: true, updatedAt: true } }),
    ]);
    return [
      ...files
        .filter((file) => isVideo(file.url))
        .map((file) => ({ id: file.id, kind: "FILE" as const, url: file.url, src: photoSrc(file.url), title: file.caption ?? file.name ?? "Video", at: file.createdAt, property: file.property })),
      ...tubes
        .filter((one) => one.videoUrl!.trim())
        .map((one) => ({ id: `yt-${one.id}`, kind: "YOUTUBE" as const, url: one.videoUrl!, src: one.videoUrl!, title: "YouTube video", at: one.updatedAt, property: { id: one.id, name: one.name, city: one.city } })),
    ].sort((a, b) => b.at.getTime() - a.at.getTime());
  }),

  /** PUBLIC: the factsheet behind its link — no sign-in; the link's code is the only key. */
  shared: publicProcedure.input(z.object({ token: z.string().min(20).max(100) })).query(async ({ ctx, input }) => {
    const sheet = await ctx.db.factsheet.findUnique({ where: { token: input.token }, select: { propertyId: true, eventId: true, content: true } });
    const loaded = sheet ? await loadFactsheet(ctx.db, sheet) : null;
    if (!loaded) throw new TRPCError({ code: "NOT_FOUND", message: "This factsheet is not shared any more." });
    return resolveFactsheet(loaded.base, loaded.content);
  }),
});
