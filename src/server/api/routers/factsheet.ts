import { randomBytes } from "crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { env } from "~/env";
import { isVideo, photoSrc } from "~/lib/media";
import { distanceKm, measuredPlaces } from "~/lib/scouting";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "~/server/api/trpc";
import { legsForMode } from "~/server/api/routers/travel";
import { logAudit } from "~/server/audit";

/** How many places its "Nearby" page lists: the nearest few, as on the examples. */
const NEARBY = 4;

/**
 * A property's factsheet for guests (doc §3.10, the owner 2026-12-04: "a nice
 * pdf or preferably link that we share with the guests … no rates"). Made
 * from the Media tab; everything on it is read from the property when the
 * page is opened — its photos in the Media tab's order, its room types, its
 * amenities, and the nearest of the event's places — so it never goes stale
 * and nothing is copied. Never a rate, a contact, a note or a client.
 */
export const factsheetRouter = createTRPCRouter({
  /** The Media tab's factsheet box: the link if there is one, and the events it could be for. */
  forProperty: protectedProcedure.input(z.object({ propertyId: z.string() })).query(async ({ ctx, input }) => {
    const property = await ctx.db.property.findUnique({
      where: { id: input.propertyId },
      select: {
        factsheetToken: true,
        factsheetMadeAt: true,
        factsheetEventId: true,
        factsheetTagline: true,
        scoutingEntries: { select: { event: { select: { id: true, name: true, startDate: true } } } },
        _count: { select: { photos: true } },
      },
    });
    if (!property) throw new TRPCError({ code: "NOT_FOUND", message: "This property no longer exists." });
    return {
      token: property.factsheetToken,
      madeAt: property.factsheetMadeAt,
      eventId: property.factsheetEventId,
      tagline: property.factsheetTagline,
      photos: property._count.photos,
      events: property.scoutingEntries.map((entry) => entry.event).sort((a, b) => b.startDate.getTime() - a.startDate.getTime()),
    };
  }),

  /**
   * Make the link, or save which event's places it shows and its closing line.
   * The link stays the same once made, so one already sent keeps working.
   */
  save: protectedProcedure
    .input(z.object({ propertyId: z.string(), eventId: z.string().nullable(), tagline: z.string().trim().max(120).nullable() }))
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
          factsheetTagline: input.tagline || null,
        },
        select: { factsheetToken: true },
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.propertyId, summary: made ? "Factsheet link made" : "Factsheet changed" });
      return updated;
    }),

  /** Switch the link off: the page stops showing at once. Making it again gives a new link. */
  switchOff: protectedProcedure.input(z.object({ propertyId: z.string() })).mutation(async ({ ctx, input }) => {
    await ctx.db.property.update({ where: { id: input.propertyId }, data: { factsheetToken: null, factsheetMadeAt: null } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.propertyId, summary: "Factsheet link switched off" });
    return { ok: true };
  }),

  /** PUBLIC: the factsheet behind its link — no sign-in; the link's code is the only key. */
  shared: publicProcedure.input(z.object({ token: z.string().min(20).max(100) })).query(async ({ ctx, input }) => {
    const property = await ctx.db.property.findUnique({
      where: { factsheetToken: input.token },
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
        factsheetTagline: true,
        amenities: { select: { label: true }, orderBy: { sortOrder: "asc" } },
        categories: {
          orderBy: { sortOrder: "asc" },
          select: { id: true, name: true, unitCount: true, capacity: true, bedConfiguration: true, bedrooms: true, bathrooms: true, size: true },
        },
        photos: { orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true, url: true, caption: true, categoryId: true } },
        factsheetEvent: {
          select: {
            placesOfInterest: { select: { name: true, category: true, latitude: true, longitude: true, layer: { select: { measured: true } } } },
          },
        },
        // The words the team wrote about it for clients, on its latest rate card.
        rateCards: { where: { description: { not: null } }, orderBy: { rateCard: { updatedAt: "desc" } }, take: 1, select: { description: true } },
      },
    });
    if (!property) throw new TRPCError({ code: "NOT_FOUND", message: "This factsheet is not shared any more." });

    // The nearest of the places distances are measured to (doc §3.7), straight-line first, then the drive.
    const from = property.latitude !== null && property.longitude !== null ? { latitude: property.latitude, longitude: property.longitude } : null;
    const places = from
      ? measuredPlaces(property.factsheetEvent?.placesOfInterest ?? [])
          .map((place) => ({ name: place.name, latitude: place.latitude, longitude: place.longitude, km: distanceKm(from, place) }))
          .sort((a, b) => a.km - b.km)
          .slice(0, NEARBY)
      : [];
    const key = env.GOOGLE_MAPS_SERVER_KEY;
    const drives = from && key && places.length ? await legsForMode("DRIVE", from, places.map(({ latitude, longitude }) => ({ latitude, longitude })), key).catch(() => []) : [];

    // Photos only: a video does not print, and a factsheet is read as much on paper as on a phone.
    const photos = property.photos
      .filter((photo) => !isVideo(photo.url))
      .map((photo) => ({ id: photo.id, src: photoSrc(photo.url), caption: photo.caption, categoryId: photo.categoryId }));

    return {
      name: property.name,
      type: property.type,
      stars: property.stars,
      address: property.address,
      area: property.area,
      city: property.city,
      mapUrl: from
        ? `https://www.google.com/maps/search/?api=1&query=${from.latitude},${from.longitude}`
        : property.address
          ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([property.name, property.address, property.city].filter(Boolean).join(", "))}`
          : null,
      description: property.rateCards[0]?.description?.trim() || null,
      details: [
        property.checkInTime && { label: "Check-in", value: `from ${property.checkInTime}` },
        property.checkOutTime && { label: "Check-out", value: `until ${property.checkOutTime}` },
        property.breakfast && { label: "Breakfast", value: property.breakfast },
        property.cleaning && { label: "Cleaning", value: property.cleaning },
        property.laundry && { label: "Laundry", value: property.laundry },
        property.gym && { label: "Gym", value: property.gym },
        property.publicTransport && { label: "Public transport", value: property.publicTransport },
      ].filter((detail): detail is { label: string; value: string } => Boolean(detail)),
      amenities: property.amenities.map((amenity) => amenity.label),
      rooms: property.categories.map((category) => ({
        id: category.id,
        name: category.name,
        units: category.unitCount,
        sleeps: category.capacity,
        beds: category.bedConfiguration,
        bedrooms: category.bedrooms,
        bathrooms: category.bathrooms,
        size: category.size,
      })),
      totalRooms: property.categories.reduce((sum, category) => sum + category.unitCount, 0) || property.totalRooms || null,
      photos,
      // By road when Google answers, else as the crow flies.
      nearby: places.map((place, index) => {
        const drive = drives[index];
        return { name: place.name, km: drive ? drive.metres / 1000 : place.km, minutes: drive ? Math.max(1, Math.round(drive.seconds / 60)) : null };
      }).sort((a, b) => (a.minutes ?? 0) - (b.minutes ?? 0) || a.km - b.km),
      tagline: property.factsheetTagline,
    };
  }),
});
