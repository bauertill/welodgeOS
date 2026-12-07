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
  where: Prisma.PropertyWhereUniqueInput,
  /** The event to measure from — the editor's choice before it is saved; else the saved one, else its latest. */
  eventId?: string | null,
) {
  const property = await db.property.findUnique({
    where,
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
      factsheetToken: true,
      factsheetMadeAt: true,
      factsheetEventId: true,
      factsheetContent: true,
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
  const parsed = factsheetContent.safeParse(property.factsheetContent ?? {});
  const content = parsed.success ? parsed.data : ({} as FactsheetContent);
  // Every place of the event the team can tick (2026-12-04) — a hotel from research is not one — nearest first.
  const latest = [...property.scoutingEntries].sort((a, b) => b.event.startDate.getTime() - a.event.startDate.getTime())[0]?.event.id ?? null;
  const measuredFrom = eventId !== undefined ? eventId : (property.factsheetEventId ?? latest);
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

/**
 * A property's factsheet for guests (doc §3.10, the owner 2026-12-04): a page
 * behind a link, and its PDF, made and edited from the Media tab — the team
 * can change its words and swap its photos; the rest is read from the property
 * each time, so it never goes stale.
 */
export const factsheetRouter = createTRPCRouter({
  /** The Media tab's factsheet box and its editor: the link, the events, what OS has and what the team changed. */
  forProperty: protectedProcedure.input(z.object({ propertyId: z.string(), eventId: z.string().optional() })).query(async ({ ctx, input }) => {
    const loaded = await loadFactsheet(ctx.db, { id: input.propertyId }, input.eventId);
    if (!loaded) throw new TRPCError({ code: "NOT_FOUND", message: "This property no longer exists." });
    const { property, base, content } = loaded;
    return {
      token: property.factsheetToken,
      madeAt: property.factsheetMadeAt,
      eventId: property.factsheetEventId,
      events: property.scoutingEntries.map((entry) => entry.event).sort((a, b) => b.startDate.getTime() - a.startDate.getTime()),
      base,
      content,
    };
  }),

  /**
   * Make the link, or save the team's changes and which event's places it
   * lists. The link stays the same once made, so one already sent keeps working.
   */
  save: protectedProcedure
    .input(z.object({ propertyId: z.string(), eventId: z.string().nullable(), content: factsheetContent }))
    .mutation(async ({ ctx, input }) => {
      const before = await ctx.db.property.findUnique({
        where: { id: input.propertyId },
        select: { factsheetToken: true, scoutingEntries: { select: { eventId: true } } },
      });
      if (!before) throw new TRPCError({ code: "NOT_FOUND", message: "This property no longer exists." });
      if (input.eventId && !before.scoutingEntries.some((entry) => entry.eventId === input.eventId)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This property is not on that event." });
      }
      const made = !before.factsheetToken;
      const updated = await ctx.db.property.update({
        where: { id: input.propertyId },
        data: {
          ...(made ? { factsheetToken: randomBytes(24).toString("base64url"), factsheetMadeAt: new Date() } : {}),
          factsheetEventId: input.eventId,
          factsheetContent: input.content as Prisma.InputJsonValue,
        },
        select: { factsheetToken: true },
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.propertyId, summary: made ? "Factsheet link made" : "Factsheet changed" });
      return updated;
    }),

  /** Switch the link off: the page stops showing at once. Making it again gives a new link; the changes are kept. */
  switchOff: protectedProcedure.input(z.object({ propertyId: z.string() })).mutation(async ({ ctx, input }) => {
    await ctx.db.property.update({ where: { id: input.propertyId }, data: { factsheetToken: null, factsheetMadeAt: null } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.propertyId, summary: "Factsheet link switched off" });
    return { ok: true };
  }),

  /** PUBLIC: the factsheet behind its link — no sign-in; the link's code is the only key. */
  shared: publicProcedure.input(z.object({ token: z.string().min(20).max(100) })).query(async ({ ctx, input }) => {
    const loaded = await loadFactsheet(ctx.db, { factsheetToken: input.token });
    if (!loaded) throw new TRPCError({ code: "NOT_FOUND", message: "This factsheet is not shared any more." });
    return resolveFactsheet(loaded.base, loaded.content);
  }),
});
