import { TRPCError } from "@trpc/server";
import { Cleaning, GroupColour, PropertyType, RateInclusion, ScoutingDetail } from "generated/prisma";
import { z } from "zod";

import { autoDetailOf, contractedByContract, groupOf } from "~/lib/stages";

import { categoryContractStatusLabels, distanceKm, scoutingDetailLabels, scoutingStatusLabels } from "~/lib/scouting";
import { reverseGeocode } from "~/server/places";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { logAudit, logFieldChanges } from "~/server/audit";
import { findNearby, knownAlready } from "~/server/discover";
import { createFoundProperty, foundPlaceInput } from "~/server/found-property";
import { deliverImmediate } from "~/server/notify";
import { carryQuotedRates } from "~/server/quoted-rooms";

/** Pricing bought nights writes a ledger entry per run — the stock sheet's own time, not five seconds. */
const CARRYING = { timeout: 60_000, maxWait: 10_000 };

// The groups of an event's list, set by hand (doc §3.9, the team 2026-11-17).
const SCOUTING_STATUSES = [
  "PROSPECT",
  "CONTACTED",
  "SHORTLISTED",
  "REJECTED",
  "CONTRACTED",
] as const;

const CATEGORY_CONTRACT_STATUSES = [
  "NOT_STARTED",
  "IN_NEGOTIATION",
  "IN_CONTRACTING",
  "CONTRACTED",
] as const;

/**
 * The scouting list: which properties are on the table for a given event, and
 * how far each has got. A property lives once in the system and appears on as
 * many events' lists as we like (doc §3.5).
 */
export const scoutingRouter = createTRPCRouter({
  // --- A property on this event: its terms (doc §3.9) ------------------------

  /**
   * One entry with everything the side panel shows: the terms agreed for this
   * event, and the property's own details, contacts and contracting details —
   * with its provider's, for the fallback.
   */
  entry: protectedProcedure.input(z.object({ id: z.string() })).query(({ ctx, input }) =>
    ctx.db.scoutingEntry.findUnique({
      where: { id: input.id },
      include: {
        accountManager: { select: { id: true, name: true, email: true } },
        categoryContracts: true,
        property: {
          include: {
            categories: { orderBy: { sortOrder: "asc" } },
            contacts: { orderBy: { name: "asc" } },
            amenities: { orderBy: { sortOrder: "asc" } },
            provider: { include: { contacts: { orderBy: { name: "asc" } } } },
          },
        },
      },
    }),
  ),

  /** Save the terms agreed for this property on this event. */
  updateTerms: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        accountManagerId: z.string().nullable(),
        applicablePeriod: z.string().max(5000),
        ratesInclude: z.string().max(5000),
        deposit: z.string().max(5000),
        cancellationTerms: z.string().max(5000),
        paymentTerms: z.string().max(5000),
        extraCosts: z.string().max(5000),
        blockExpiry: z.date().nullable(),
        roomingListDeadline: z.date().nullable(),
        minimumStayNights: z.number().int().min(1, "A minimum stay is at least one night.").max(365).nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...terms } = input;
      const text = (value: string) => (value.trim() ? value.trim() : null);
      const updated = await ctx.db.scoutingEntry.update({
        where: { id },
        data: {
          ...terms,
          applicablePeriod: text(terms.applicablePeriod),
          ratesInclude: text(terms.ratesInclude),
          deposit: text(terms.deposit),
          cancellationTerms: text(terms.cancellationTerms),
          paymentTerms: text(terms.paymentTerms),
          extraCosts: text(terms.extraCosts),
        },
      });
      await logAudit(ctx.db, {
        actorId: ctx.session.user.id,
        entity: "ScoutingEntry",
        entityId: id,
        summary: "Terms updated",
      });
      return updated;
    }),

  /**
   * The rates and taxes agreed for one room category on this event (doc
   * §3.9). Stored beside the category's contract status for this event, so
   * another event's rates for the same room type are never touched. A
   * category with no contract row yet gets one, still "in negotiation".
   */
  setCategoryTerms: protectedProcedure
    .input(
      z.object({
        scoutingEntryId: z.string(),
        categoryId: z.string(),
        ratePerNightCents: z.number().int().min(0).nullable(),
        rateCurrency: z.string().length(3).nullable(),
        rateIncludes: z.array(z.nativeEnum(RateInclusion)),
        rateIncludesOther: z.string().max(2000),
        cleaning: z.nativeEnum(Cleaning).nullable(),
        cleaningOther: z.string().max(2000),
        totBasisPoints: z.number().int().min(0).max(10000).nullable(),
        otherTaxes: z.string().max(2000),
        applicablePeriod: z.string().max(2000),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { scoutingEntryId, categoryId, ...terms } = input;
      const text = (value: string) => (value.trim() ? value.trim() : null);
      if (terms.ratePerNightCents !== null && !terms.rateCurrency) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Say which currency the buying rate is in." });
      }
      const data = {
        ratePerNightCents: terms.ratePerNightCents,
        // A currency with no amount behind it is noise (§4.5).
        rateCurrency: terms.ratePerNightCents === null ? null : terms.rateCurrency,
        rateIncludes: [...new Set(terms.rateIncludes)],
        rateIncludesOther: text(terms.rateIncludesOther),
        cleaning: terms.cleaning,
        // Words for the cleaning only mean something when it is "Other".
        cleaningOther: terms.cleaning === "OTHER" ? text(terms.cleaningOther) : null,
        totBasisPoints: terms.totBasisPoints,
        otherTaxes: text(terms.otherTaxes),
        applicablePeriod: text(terms.applicablePeriod),
      };
      const saved = await ctx.db.categoryContract.upsert({
        where: { scoutingEntryId_categoryId: { scoutingEntryId, categoryId } },
        update: data,
        create: { scoutingEntryId, categoryId, ...data },
      });
      await logAudit(ctx.db, {
        actorId: ctx.session.user.id,
        entity: "ScoutingEntry",
        entityId: scoutingEntryId,
        summary: "Room category rates updated",
      });
      return saved;
    }),

  // --- Groups on the Properties tab (doc §3.9) --------------------------------

  /** An event's groups, top first. */
  groups: protectedProcedure
    .input(z.object({ eventId: z.string() }))
    .query(({ ctx, input }) =>
      ctx.db.propertyGroup.findMany({
        where: { eventId: input.eventId },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      }),
    ),

  createGroup: protectedProcedure
    .input(
      z.object({
        eventId: z.string(),
        name: z.string().trim().min(1, "A group needs a name.").max(120),
        colour: z.nativeEnum(GroupColour),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const last = await ctx.db.propertyGroup.aggregate({
        where: { eventId: input.eventId },
        _max: { position: true },
      });
      // New groups go at the bottom, as on Monday.
      const group = await ctx.db.propertyGroup.create({
        data: { ...input, position: (last._max.position ?? -1) + 1 },
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Event", entityId: group.eventId, summary: `Property group added: ${group.name}` });
      return group;
    }),

  /** Rename or recolour a group. */
  updateGroup: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        name: z.string().trim().min(1, "A group needs a name.").max(120).optional(),
        colour: z.nativeEnum(GroupColour).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const before = await ctx.db.propertyGroup.findUniqueOrThrow({ where: { id: input.id } });
      const after = await ctx.db.propertyGroup.update({
        where: { id: input.id },
        data: { name: input.name, colour: input.colour },
      });
      await logFieldChanges(ctx.db, { actorId: ctx.session.user.id, entity: "Event", entityId: after.eventId, summary: `Property group changed: ${after.name}` }, before, after, [
        { key: "name", label: "Name" },
        { key: "colour", label: "Colour" },
      ]);
      return after;
    }),

  /** Move a group one place up or down the page. */
  moveGroup: protectedProcedure
    .input(z.object({ id: z.string(), direction: z.enum(["up", "down"]) }))
    .mutation(async ({ ctx, input }) => {
      const group = await ctx.db.propertyGroup.findUniqueOrThrow({ where: { id: input.id } });
      const siblings = await ctx.db.propertyGroup.findMany({
        where: { eventId: group.eventId },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      });
      const index = siblings.findIndex((sibling) => sibling.id === group.id);
      const swapWith = siblings[input.direction === "up" ? index - 1 : index + 1];
      if (!swapWith) return;
      // Renumber the whole list, so positions stay a clean 0, 1, 2… however
      // groups were made.
      const order = siblings.map((sibling) => sibling.id);
      order[index] = swapWith.id;
      order[siblings.indexOf(swapWith)] = group.id;
      await ctx.db.$transaction(
        order.map((id, position) => ctx.db.propertyGroup.update({ where: { id }, data: { position } })),
      );
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Event", entityId: group.eventId, summary: `Property group moved ${input.direction}: ${group.name}` });
    }),

  /** Delete a group. Its properties stay on the list, under "No group". */
  deleteGroup: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const group = await ctx.db.propertyGroup.delete({ where: { id: input.id } });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Event", entityId: group.eventId, summary: `Property group removed: ${group.name} — its properties are now under No group` });
      return group;
    }),

  /** Put a property into a group on this event, or into none with `null`. */
  setGroup: protectedProcedure
    .input(z.object({ id: z.string(), groupId: z.string().nullable() }))
    .mutation(async ({ ctx, input }) => {
      const entry = await ctx.db.scoutingEntry.findUniqueOrThrow({ where: { id: input.id }, include: { group: { select: { name: true } } } });
      if (input.groupId) {
        const group = await ctx.db.propertyGroup.findUnique({ where: { id: input.groupId } });
        // A group belongs to one event; a property cannot join another event's.
        if (!group || group.eventId !== entry.eventId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "That group is not on this event." });
        }
      }
      const after = await ctx.db.scoutingEntry.update({
        where: { id: input.id },
        data: { groupId: input.groupId },
        include: { group: { select: { name: true } } },
      });
      if (entry.groupId !== after.groupId)
        await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "ScoutingEntry", entityId: entry.id, summary: "Group changed", changes: `Group: ${entry.group?.name ?? "No group"} → ${after.group?.name ?? "No group"}` });
      return after;
    }),

  listForEvent: protectedProcedure
    .input(
      z.object({
        eventId: z.string(),
        status: z.enum(SCOUTING_STATUSES).optional(),
        /** Any of these types; none chosen means every type (doc §3.9). */
        types: z.array(z.nativeEnum(PropertyType)).default([]),
        amenityIds: z.array(z.string()).default([]),
        /** One chain's properties on this event (doc §3.9). */
        providerId: z.string().optional(),
        /** Only the hotels that have sent a quotation (doc §3.10). */
        hasQuotations: z.boolean().default(false),
      }),
    )
    .query(async ({ ctx, input }) => {
      const entries = await ctx.db.scoutingEntry.findMany({
        where: {
          eventId: input.eventId,
          status: input.status,
          ...(input.hasQuotations && { quotations: { some: {} } }),
          property: {
            ...(input.types.length ? { type: { in: input.types } } : {}),
            providerId: input.providerId,
            // Every selected amenity must be present, not just one of them —
            // the filter narrows the list rather than widening it.
            ...(input.amenityIds.length
              ? {
                  AND: input.amenityIds.map((id) => ({
                    amenities: { some: { id } },
                  })),
                }
              : {}),
          },
        },
        orderBy: { property: { name: "asc" } },
        include: {
          property: {
            include: {
              categories: { orderBy: { sortOrder: "asc" } },
              amenities: { orderBy: { sortOrder: "asc" } },
              provider: { select: { id: true, name: true } },
            },
          },
          addedBy: { select: { name: true, email: true } },
          accountManager: { select: { id: true, name: true, email: true, image: true } },
          // Absent for a category means "in negotiation" — see
          // `categoryContractStatusLabels` in ~/lib/scouting (doc §3.5).
          categoryContracts: true,
          quotations: {
            select: { id: true, status: true, validUntil: true, createdAt: true, currency: true, lines: { select: { categoryId: true, rateCents: true } } },
          },
        },
      });
      // Where each stands, worked out from its contact tasks, quotations and contracts (doc §3.9).
      const propertyIds = entries.map((entry) => entry.propertyId);
      const [tasks, contracts, lastUpdates, visited] = await Promise.all([
        ctx.db.task.findMany({
          where: { eventId: input.eventId, propertyId: { in: propertyIds }, type: { name: "Hotel contact" } },
          orderBy: { createdAt: "desc" },
          select: { id: true, propertyId: true, status: true, outcome: true },
        }),
        ctx.db.contract.findMany({
          where: { eventId: input.eventId, party: "SUPPLIER", OR: [{ propertyId: { in: propertyIds } }, { alsoCovers: { some: { id: { in: propertyIds } } } }] },
          select: { propertyId: true, alsoCovers: { select: { id: true } } },
        }),
        // The newest update written on each property, for "Last update".
        ctx.db.update.groupBy({ by: ["propertyId"], where: { propertyId: { in: propertyIds } }, _max: { createdAt: true } }),
        // Each property's latest site visit verdict, for its badge (doc §3.12).
        ctx.db.siteVisitUnit.findMany({
          where: { propertyId: { in: propertyIds }, verdict: { not: null } },
          orderBy: [{ visit: { visitedOn: "desc" } }, { visit: { createdAt: "desc" } }],
          select: { propertyId: true, verdict: true, verdictNote: true, visit: { select: { id: true, visitedOn: true } } },
        }),
      ]);
      const visitOf = new Map<string, (typeof visited)[number]>();
      for (const unit of visited) if (unit.propertyId && !visitOf.has(unit.propertyId)) visitOf.set(unit.propertyId, unit);
      const lastUpdateOf = new Map(lastUpdates.map((row) => [row.propertyId, row._max.createdAt]));
      // A contract covering several of a provider's properties contracts each of them (doc §7.1).
      const contracted = new Set(contracts.flatMap((contract) => [contract.propertyId, ...contract.alsoCovers.map((property) => property.id)]));
      return entries.map((entry) => {
        const contactTasks = tasks.filter((task) => task.propertyId === entry.propertyId);
        const hasSupplierContract = contracted.has(entry.propertyId);
        // The latest of: an update on the property, a quotation in, a change on this event's entry.
        const lastUpdate = [lastUpdateOf.get(entry.propertyId), entry.updatedAt, ...entry.quotations.map((quotation) => quotation.createdAt)]
          .filter((date): date is Date => Boolean(date))
          .reduce((latest, date) => (date > latest ? date : latest));
        return {
          ...entry,
          hasSupplierContract,
          group: groupOf({ ...entry, hasSupplierContract }),
          autoDetail: autoDetailOf({ ...entry, contactTasks, contracted: contractedByContract({ ...entry, hasSupplierContract }) }),
          // The cheapest night it offers — a buying rate agreed, or a rate in a quotation not declined — for the price filter (doc §3.9).
          rates: [
            ...entry.categoryContracts
              .filter((contract) => contract.ratePerNightCents !== null)
              .map((contract) => ({ categoryId: contract.categoryId, cents: contract.ratePerNightCents!, currency: contract.rateCurrency ?? "USD" })),
            ...entry.quotations
              .filter((quotation) => quotation.status !== "DECLINED")
              .flatMap((quotation) => quotation.lines.map((line) => ({ categoryId: line.categoryId, cents: line.rateCents, currency: quotation.currency }))),
          ],
          lastUpdate,
          siteVisit: visitOf.get(entry.propertyId) ?? null,
          contactTaskId: contactTasks.find((task) => task.status !== "DONE")?.id ?? contactTasks[0]?.id ?? null,
        };
      });
    }),


  /**
   * Places to stay around one of the event's places of interest that are not
   * in our system (doc §3.9), from Google Maps — searched from the
   * Properties tab's map, in general rather than for a client.
   */
  discoverNear: protectedProcedure
    .input(
      z.object({
        eventId: z.string(),
        /** One of the event's places of interest — or, instead, any address found on the map. */
        placeId: z.string().optional(),
        address: z.object({ label: z.string().max(300), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).optional(),
        radiusKm: z.number().min(1).max(30).default(5),
      }),
    )
    .query(async ({ ctx, input }) => {
      const place = input.address
        ? { name: input.address.label, latitude: input.address.latitude, longitude: input.address.longitude }
        : await ctx.db.placeOfInterest.findFirstOrThrow({
            where: { id: input.placeId ?? "", eventId: input.eventId },
            select: { name: true, latitude: true, longitude: true },
          });
      const result = await findNearby(place, input.radiusKm, { hotels: true, apartments: true });
      if (!result) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "The map search did not answer — try again in a minute." });
      const ours = await ctx.db.property.findMany({ select: { id: true, name: true, address: true, latitude: true, longitude: true } });
      const found = result.found
        .filter((candidate) => !knownAlready(candidate, ours))
        .map((candidate) => ({ ...candidate, km: distanceKm(candidate, place) }))
        .filter((candidate) => candidate.km <= input.radiusKm)
        .sort((a, b) => a.km - b.km);
      return { source: result.source, placeName: place.name, found };
    }),

  /** A place found on the event's map, added to our properties and the event, with a contact task (doc §3.9, §4.11). */
  addFound: protectedProcedure
    .input(z.object({ eventId: z.string(), placeName: z.string().max(300), place: foundPlaceInput }))
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.db.$transaction(async (tx) => {
        const event = await tx.event.findUniqueOrThrow({ where: { id: input.eventId }, select: { name: true } });
        return createFoundProperty(tx, {
          place: input.place,
          eventId: input.eventId,
          salesRequestId: null,
          foundWhile: `near ${input.placeName} for ${event.name}`,
          actorId: ctx.session.user.id,
        });
      });
      await deliverImmediate(ctx.db);
      return result;
    }),

  /**
   * A property added by pointing at the map (doc §3.9, 2026-10-13) — spotted
   * on the ground, under development, not on Google: on our properties and
   * the event's board, with a hotel contact task, as one found by search.
   */
  addFromMap: protectedProcedure
    .input(
      z.object({
        eventId: z.string(),
        name: z.string().trim().min(1, "Give it a name — even a working one, like Hotel under construction on 5th").max(300),
        type: z.nativeEnum(PropertyType),
        stars: z.number().int().min(1).max(5).nullable(),
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        address: z.string().max(500),
        city: z.string().max(200).nullable(),
        country: z.string().max(200).nullable(),
        underDevelopment: z.boolean(),
        note: z.string().max(5000),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.db.$transaction(async (tx) => {
        const event = await tx.event.findUniqueOrThrow({ where: { id: input.eventId }, select: { name: true } });
        const made = await createFoundProperty(tx, {
          place: {
            name: input.name,
            type: input.type,
            latitude: input.latitude,
            longitude: input.longitude,
            address: input.address.trim() || null,
            city: input.city,
            country: input.country,
            website: null,
            phone: null,
            stars: input.stars,
            rooms: null,
            source: "map",
          },
          eventId: input.eventId,
          salesRequestId: null,
          foundWhile: `for ${event.name}`,
          actorId: ctx.session.user.id,
        });
        const extra = [input.underDevelopment ? "Under development." : null, input.note.trim() || null].filter(Boolean).join(" ");
        if (extra) {
          const property = await tx.property.findUniqueOrThrow({ where: { id: made.id }, select: { notes: true } });
          await tx.property.update({ where: { id: made.id }, data: { notes: [property.notes, extra].filter(Boolean).join("\n") } });
        }
        return made;
      });
      await deliverImmediate(ctx.db);
      return result;
    }),

  /** The address at a point on the map, to start a property added there. */
  addressAt: protectedProcedure
    .input(z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }))
    .query(({ input }) => reverseGeocode(input.latitude, input.longitude)),

  /** Properties not yet on this event's list, for the "add" picker. */
  candidates: protectedProcedure
    .input(z.object({ eventId: z.string() }))
    .query(({ ctx, input }) =>
      ctx.db.property.findMany({
        where: { scoutingEntries: { none: { eventId: input.eventId } } },
        orderBy: { name: "asc" },
        select: { id: true, name: true, city: true, type: true },
      }),
    ),

  add: protectedProcedure
    .input(z.object({ eventId: z.string(), propertyId: z.string() }))
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const entry = await tx.scoutingEntry.create({
          data: { ...input, addedById: ctx.session.user.id },
        });
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "ScoutingEntry",
          entityId: entry.id,
          summary: "Added to the scouting list",
        });
        return entry;
      }),
    ),

  /** Move one property, or several at once, into a group (doc §3.9). */
  setStatus: protectedProcedure
    .input(z.object({ ids: z.array(z.string()).min(1).max(500), status: z.enum(SCOUTING_STATUSES) }))
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const before = await tx.scoutingEntry.findMany({ where: { id: { in: input.ids } }, select: { id: true, status: true } });
        await tx.scoutingEntry.updateMany({ where: { id: { in: input.ids } }, data: { status: input.status } });
        const carried: string[] = [];
        const undecided: string[] = [];
        for (const entry of before) {
          if (entry.status === input.status) continue;
          await logAudit(tx, {
            actorId: ctx.session.user.id,
            entity: "ScoutingEntry",
            entityId: entry.id,
            summary: `Group: ${scoutingStatusLabels[entry.status]} → ${scoutingStatusLabels[input.status]}`,
          });
          // Into Contracted: the rates of the quotation on record come with it (doc §3.9).
          if (input.status === "CONTRACTED") {
            const result = await carryQuotedRates(tx, ctx.session.user.id, entry.id, null);
            carried.push(...result.carried);
            undecided.push(...result.undecided);
          }
        }
        return { moved: before.length, carried, undecided };
      }, CARRYING),
    ),

  /** The status beneath the group, set by hand — or back to what the system works out, with null. */
  setDetail: protectedProcedure
    .input(z.object({ id: z.string(), detail: z.nativeEnum(ScoutingDetail).nullable() }))
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const before = await tx.scoutingEntry.findUniqueOrThrow({ where: { id: input.id }, select: { detail: true } });
        const updated = await tx.scoutingEntry.update({ where: { id: input.id }, data: { detail: input.detail } });
        if (before.detail !== input.detail) {
          await logAudit(tx, {
            actorId: ctx.session.user.id,
            entity: "ScoutingEntry",
            entityId: input.id,
            summary: `Status: ${before.detail ? scoutingDetailLabels[before.detail] : "worked out"} → ${input.detail ? scoutingDetailLabels[input.detail] : "worked out"}`,
          });
        }
        return updated;
      }),
    ),

  /**
   * One room category's own supplier-contract status on this event's
   * scouting list — the granular fact that materialising a category into
   * inventory is actually gated on (doc §3.5, §3.6).
   */
  setCategoryContractStatus: protectedProcedure
    .input(
      z.object({
        scoutingEntryId: z.string(),
        categoryId: z.string(),
        status: z.enum(CATEGORY_CONTRACT_STATUSES),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const before = await tx.categoryContract.findUnique({
          where: {
            scoutingEntryId_categoryId: {
              scoutingEntryId: input.scoutingEntryId,
              categoryId: input.categoryId,
            },
          },
        });
        const contract = await tx.categoryContract.upsert({
          where: {
            scoutingEntryId_categoryId: {
              scoutingEntryId: input.scoutingEntryId,
              categoryId: input.categoryId,
            },
          },
          update: { status: input.status },
          create: {
            scoutingEntryId: input.scoutingEntryId,
            categoryId: input.categoryId,
            status: input.status,
          },
        });
        const beforeStatus = before?.status ?? "NOT_STARTED";
        if (beforeStatus !== input.status) {
          await logAudit(tx, {
            actorId: ctx.session.user.id,
            entity: "CategoryContract",
            entityId: contract.id,
            summary: `Contract status: ${categoryContractStatusLabels[beforeStatus] || "—"} → ${categoryContractStatusLabels[input.status] || "—"}`,
          });
        }
        // Marked Contracted: the quotation's rates come through (doc §3.9, the team 2026-11-17).
        const result =
          input.status === "CONTRACTED" && beforeStatus !== "CONTRACTED"
            ? await carryQuotedRates(tx, ctx.session.user.id, input.scoutingEntryId, [input.categoryId])
            : { carried: [], undecided: [] };
        return { ...contract, ...result };
      }, CARRYING),
    ),

  setNotes: protectedProcedure
    .input(z.object({ id: z.string(), notes: z.string() }))
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const notes = input.notes.trim() || null;
        const updated = await tx.scoutingEntry.update({
          where: { id: input.id },
          data: { notes },
        });
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "ScoutingEntry",
          entityId: input.id,
          summary: "Notes updated",
        });
        return updated;
      }),
    ),

  /**
   * A property taken off the event's board from its pin on the map (the owner,
   * 2026-11-24: "we should also be able to remove properties") — and, if a
   * layer is given, kept on the map as a point there, as research. The
   * property stays in our library for other events.
   */
  removeFromMap: protectedProcedure
    .input(z.object({ id: z.string(), layerId: z.string().nullable() }))
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const entry = await tx.scoutingEntry.findUniqueOrThrow({
          where: { id: input.id },
          include: { property: { select: { id: true, name: true, latitude: true, longitude: true, address: true, stars: true } }, event: { select: { id: true, name: true } } },
        });
        let kept: string | null = null;
        if (input.layerId) {
          const layer = await tx.mapLayer.findUnique({ where: { id: input.layerId }, select: { eventId: true, name: true } });
          if (layer?.eventId !== entry.eventId) throw new TRPCError({ code: "BAD_REQUEST", message: "That layer is not on this event's map." });
          const { property } = entry;
          if (property.latitude === null || property.longitude === null) throw new TRPCError({ code: "BAD_REQUEST", message: `${property.name} has no position, so it cannot stay on the map.` });
          const name = property.name;
          const taken = await tx.placeOfInterest.findFirst({ where: { eventId: entry.eventId, name: { equals: name, mode: "insensitive" } }, select: { id: true } });
          if (!taken) {
            await tx.placeOfInterest.create({
              data: { eventId: entry.eventId, layerId: input.layerId, name, stars: property.stars, category: "OTHER", latitude: property.latitude, longitude: property.longitude, address: property.address, notes: "Was on the properties board; taken off it and kept on the map." },
            });
          }
          kept = layer.name;
        }
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "Property",
          entityId: entry.propertyId,
          summary: `Removed from "${entry.event.name}"'s scouting list, from the map${kept ? ` — kept on the map's ${kept} layer` : ""}`,
        });
        await tx.scoutingEntry.delete({ where: { id: input.id } });
        return { kept };
      }),
    ),

  remove: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        // Written before the delete, and against the property (not the
        // scouting entry itself) — once removed, there is no scouting-entry
        // page left for this to show up on.
        const entry = await tx.scoutingEntry.findUniqueOrThrow({
          where: { id: input.id },
          include: { property: { select: { id: true, name: true } }, event: true },
        });
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "Property",
          entityId: entry.propertyId,
          summary: `Removed from "${entry.event.name}"'s scouting list`,
        });
        return tx.scoutingEntry.delete({ where: { id: input.id } });
      }),
    ),
});
