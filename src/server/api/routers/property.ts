import type { Prisma } from "generated/prisma";
import { PropertyType } from "generated/prisma";
import { TRPCError } from "@trpc/server";
import { randomBytes } from "crypto";
import { z } from "zod";

import { contractingFields, propertyDetailFields, propertyServiceFields } from "~/lib/contracting";
import { looksLike, type Scouted } from "~/lib/similar-properties";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "~/server/api/trpc";
import { eventRates } from "~/server/event-rates";
import { findContacts } from "~/server/find-contacts";
import { geocode, placeDetails, searchPlaces } from "~/server/places";
import { trimRooms } from "~/server/room-count";
import { diffFields, logAudit, logFieldChanges } from "~/server/audit";
import { deliverImmediate, notify } from "~/server/notify";
import { isHotelLike } from "~/lib/scouting";
import { FILE_LINK_MESSAGE, isFileLink, isStoredLink, STORED_PREFIX } from "~/lib/file-link";
import { deleteStored } from "~/server/files";

/**
 * A room category. Hotels fill in `bedConfiguration`; apartments fill in
 * `bedrooms` and `bathrooms`. Both always carry a unit count and a capacity —
 * they are the countable, sellable thing (doc §3.2, §3.3).
 */
const categoryInput = z.object({
  /** Present when the category already exists. Room slots hang off this id, so
   * an edit must keep it rather than replacing the row (doc §2.1). */
  id: z.string().optional(),
  name: z.string().min(1, "Give the category a name"),
  unitCount: z.number().int().min(0),
  capacity: z.number().int().min(1),
  /** Rooms, or parking spaces (doc §3.9). Left out: unchanged, or rooms when new. */
  kind: z.enum(["ROOM", "PARKING", "MEETING_ROOM"]).optional(),
  bedConfiguration: z.string().optional(),
  bedrooms: z.number().int().min(0).optional(),
  bathrooms: z.number().min(0).optional(),
  indicativePriceMinCents: z.number().int().min(0).optional(),
  indicativePriceMaxCents: z.number().int().min(0).optional(),
  currency: z.string().length(3).default("USD"),
  size: z.string().max(200).optional(),
  notes: z.string().max(2000).optional(),
});

const contactInput = z.object({
  name: z.string().min(1),
  role: z.string().optional(),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().optional(),
});

/** The properties a new one looks like (doc §3.1), most alike first. */
async function similarTo(db: Prisma.TransactionClient, scouted: Scouted, excludeId?: string) {
  const all = await db.property.findMany({
    where: excludeId ? { id: { not: excludeId } } : {},
    select: {
      id: true,
      name: true,
      address: true,
      city: true,
      type: true,
      latitude: true,
      longitude: true,
      scoutingEntries: { select: { eventId: true } },
    },
  });
  return all
    .map((property) => ({ ...property, reason: looksLike(scouted, property) }))
    .filter((property): property is typeof property & { reason: string } => property.reason !== null)
    .map(({ scoutingEntries, ...property }) => ({ ...property, eventIds: scoutingEntries.map((entry) => entry.eventId) }))
    .slice(0, 5);
}

const propertyInput = z.object({
  name: z.string().min(1, "A property needs a name"),
  type: z.nativeEnum(PropertyType),
  address: z.string().optional(),
  city: z.string().optional(),
  country: z.string().optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  stars: z.number().int().min(1).max(5).optional(),
  totalRooms: z.number().int().min(0).optional(),
  website: z.string().optional(),
  phone: z.string().optional(),
  notes: z.string().optional(),
  // The rest of what the team records about a property (doc §3.9).
  area: z.string().optional(),
  yearBuilt: z.number().int().min(1000).max(2100).optional(),
  generalEmail: z.string().optional(),
  videoUrl: z.string().optional(),
  checkInTime: z.string().optional(),
  checkOutTime: z.string().optional(),
  breakfast: z.string().optional(),
  cleaning: z.string().optional(),
  laundry: z.string().optional(),
  gym: z.string().optional(),
  publicTransport: z.string().optional(),
  tradeName: z.string().optional(),
  vatNumber: z.string().optional(),
  registrationNumber: z.string().optional(),
  bankName: z.string().optional(),
  accountHolder: z.string().optional(),
  accountNumber: z.string().optional(),
  routingNumber: z.string().optional(),
  iban: z.string().optional(),
  bic: z.string().optional(),
  signatoryName: z.string().optional(),
  signatoryTitle: z.string().optional(),
  contractEmail: z.string().optional(),
  providerId: z.string().nullable().optional(),
  amenityIds: z.array(z.string()).default([]),
  categories: z.array(categoryInput).default([]),
  contacts: z.array(contactInput).default([]),
});

/** Everything a property card or row needs, in one shape. */
const detail = {
  categories: { orderBy: { sortOrder: "asc" } },
  contacts: { orderBy: { name: "asc" } },
  amenities: { orderBy: { sortOrder: "asc" } },
  scoutedBy: { select: { name: true, email: true } },
  // The chain or group, with what a property falls back on (doc §3.9).
  provider: { include: { contacts: { orderBy: { name: "asc" } } } },
} as const;

/** Empty strings arrive from HTML inputs; the database wants nulls. */
const blank = (value: string | undefined) => (value?.trim() ? value.trim() : null);

/** Every free-text field of a property, blanked the same way. */
/** What the hotel fills in on its own form (doc §3.9) — not rates, not contracting details, not its name or type. */
const hotelFormFieldLabels = [
  { key: "address", label: "Address" },
  { key: "city", label: "City" },
  { key: "country", label: "Country" },
  { key: "phone", label: "Phone" },
  { key: "website", label: "Website" },
  { key: "area", label: "Area" },
  { key: "generalEmail", label: "General email" },
  { key: "checkInTime", label: "Check-in time" },
  { key: "checkOutTime", label: "Check-out time" },
  ...propertyServiceFields.map(({ key, label }) => ({ key, label })),
] as const;
type HotelFormTextKey = (typeof hotelFormFieldLabels)[number]["key"];
const hotelFormTextKeys = hotelFormFieldLabels.map((field) => field.key) as HotelFormTextKey[];

const textKeys = [
  "address",
  "city",
  "country",
  "website",
  "phone",
  "notes",
  ...propertyDetailFields.map((field) => field.key),
  ...propertyServiceFields.map((field) => field.key),
  ...contractingFields.map((field) => field.key),
] as const;
function cleaned<T extends { providerId?: string | null }>(property: T): T & { providerId: string | null } {
  const record = property as Record<string, unknown>;
  return {
    ...property,
    ...(Object.fromEntries(
      textKeys.map((key) => [key, blank(record[key] as string | undefined)]),
    ) as Partial<T>),
    providerId: property.providerId || null,
  };
}

// --- The hotel details form (doc §3.9, §4.11) --------------------------------
// One form, two ways in: the hotel by its link (no rates, no contracting
// details), and the team in a popup on the hotel contact task (contracting
// details too). Both save the same way.

const formInclude = {
  categories: { orderBy: { sortOrder: "asc" } },
  amenities: { select: { id: true } },
  contacts: { orderBy: { name: "asc" } },
} satisfies Prisma.PropertyInclude;
type FormProperty = Prisma.PropertyGetPayload<{ include: typeof formInclude }>;

const applyInclude = { categories: true, amenities: { select: { id: true, label: true } }, contacts: true } satisfies Prisma.PropertyInclude;
type ApplyProperty = Prisma.PropertyGetPayload<{ include: typeof applyInclude }>;

type ContractingKey = (typeof contractingFields)[number]["key"];

async function detailsFormData(db: Prisma.TransactionClient, property: FormProperty, contracting: boolean) {
  const amenities = await db.amenity.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, label: true } });
  const record = property as unknown as Record<string, unknown>;
  const text = (key: string) => (record[key] as string | null) ?? "";
  return {
    propertyName: property.name,
    type: property.type,
    submittedAt: property.contractingSubmittedAt,
    values: Object.fromEntries(hotelFormTextKeys.map((key) => [key, text(key)])) as Record<HotelFormTextKey, string>,
    contracting: contracting ? (Object.fromEntries(contractingFields.map(({ key }) => [key, text(key)])) as Record<ContractingKey, string>) : null,
    yearBuilt: property.yearBuilt ? String(property.yearBuilt) : "",
    categories: property.categories.map((category) => ({
      id: category.id,
      name: category.name,
      unitCount: String(category.unitCount || ""),
      capacity: String(category.capacity),
      bedConfiguration: category.bedConfiguration ?? "",
      bedrooms: category.bedrooms === null ? "" : String(category.bedrooms),
      bathrooms: category.bathrooms === null ? "" : String(category.bathrooms),
      size: category.size ?? "",
      notes: category.notes ?? "",
    })),
    amenityIds: property.amenities.map((amenity) => amenity.id),
    amenities,
    contacts: property.contacts.map((contact) => ({ name: contact.name, role: contact.role ?? "", email: contact.email ?? "", phone: contact.phone ?? "" })),
  };
}

const detailsInput = z.object({
  values: z.object(Object.fromEntries(hotelFormTextKeys.map((key) => [key, z.string().max(2000)])) as Record<HotelFormTextKey, z.ZodString>),
  /** The team's only. */
  contracting: z
    .object(Object.fromEntries(contractingFields.map(({ key }) => [key, z.string().max(2000)])) as Record<ContractingKey, z.ZodString>)
    .nullable()
    .optional(),
  yearBuilt: z.string().max(10),
  categories: z
    .array(
      z.object({
        id: z.string().optional(),
        name: z.string().trim().max(200),
        unitCount: z.string().max(10),
        capacity: z.string().max(10),
        bedConfiguration: z.string().max(200),
        bedrooms: z.string().max(10),
        bathrooms: z.string().max(10),
        size: z.string().max(200),
        notes: z.string().max(2000),
      }),
    )
    .max(60),
  amenityIds: z.array(z.string()).max(200),
  contacts: z.array(z.object({ name: z.string().max(200), role: z.string().max(200), email: z.string().max(300), phone: z.string().max(100) })).max(30),
});

/** Writes the form onto the property: every change in its Log. Room categories are changed or added, never removed. */
async function applyDetails(
  tx: Prisma.TransactionClient,
  before: ApplyProperty,
  input: z.infer<typeof detailsInput>,
  options: { actorId: string | null; summary: string; contracting: boolean },
) {
  const number = (value: string, label: string, decimal = false) => {
    const trimmed = value.trim().replace(",", ".");
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0 || (!decimal && !Number.isInteger(parsed))) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `${label} should be a number.` });
    }
    return parsed;
  };
  const isEmail = (value: string) => !value.trim() || /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(value.trim());
  if (!isEmail(input.values.generalEmail)) throw new TRPCError({ code: "BAD_REQUEST", message: "The general email does not look right." });
  const contracting = options.contracting ? input.contracting : null;
  if (contracting && !isEmail(contracting.contractEmail)) throw new TRPCError({ code: "BAD_REQUEST", message: "The email address for contracts does not look right." });
  const contacts = input.contacts.filter((contact) => contact.name.trim());
  if (contacts.some((contact) => !isEmail(contact.email))) throw new TRPCError({ code: "BAD_REQUEST", message: "One of the contacts' email addresses does not look right." });
  const yearBuilt = number(input.yearBuilt, "The year it was built");
  if (yearBuilt !== null && (yearBuilt < 1000 || yearBuilt > 2100)) throw new TRPCError({ code: "BAD_REQUEST", message: "The year it was built does not look right." });

  // The property itself.
  const after = await tx.property.update({
    where: { id: before.id },
    data: {
      ...Object.fromEntries(hotelFormTextKeys.map((key) => [key, blank(input.values[key])])),
      ...(contracting ? Object.fromEntries(contractingFields.map(({ key }) => [key, blank(contracting[key])])) : {}),
      yearBuilt,
      ...(options.actorId === null ? { contractingSubmittedAt: new Date() } : {}),
    },
  });
  const fieldChanges = diffFields(
    before as unknown as Record<string, unknown>,
    { ...after, yearBuilt } as unknown as Record<string, unknown>,
    [...hotelFormFieldLabels, ...(contracting ? contractingFields : []), { key: "yearBuilt", label: "Year built" }],
  );

  // Room categories: those sent with an id are changed, the others added; none is removed.
  const notes: string[] = [];
  const hotel = isHotelLike(before.type);
  let order = Math.max(-1, ...before.categories.map((category) => category.sortOrder));
  for (const sent of input.categories) {
    if (!sent.name) continue;
    const data = {
      name: sent.name,
      unitCount: number(sent.unitCount, `The rooms of "${sent.name}"`) ?? 0,
      capacity: Math.max(1, number(sent.capacity, `How many "${sent.name}" sleeps`) ?? 2),
      bedConfiguration: hotel ? blank(sent.bedConfiguration) : null,
      bedrooms: hotel ? null : number(sent.bedrooms, `The bedrooms of "${sent.name}"`),
      bathrooms: hotel ? null : number(sent.bathrooms, `The bathrooms of "${sent.name}"`, true),
      size: blank(sent.size),
      notes: blank(sent.notes),
    };
    const existing = sent.id ? before.categories.find((category) => category.id === sent.id) : undefined;
    if (existing) {
      const highest = await tx.roomSlot.findFirst({ where: { categoryId: existing.id }, orderBy: { slotNumber: "desc" }, select: { slotNumber: true } });
      if (highest && data.unitCount < highest.slotNumber) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `"${existing.name}" cannot go below ${highest.slotNumber} rooms — rooms up to #${highest.slotNumber} are in inventory.` });
      }
      const changed = (Object.keys(data) as (keyof typeof data)[]).filter((key) => (existing[key] ?? null) !== (data[key] ?? null));
      if (changed.length) {
        await tx.roomCategory.update({ where: { id: existing.id }, data });
        notes.push(`Room category changed: ${data.name}`);
      }
    } else {
      order += 1;
      await tx.roomCategory.create({ data: { ...data, propertyId: before.id, sortOrder: order } });
      notes.push(`Room category added: ${data.name} (${data.unitCount} rooms)`);
    }
  }

  // Amenities, as ticked.
  const known = new Set((await tx.amenity.findMany({ where: { id: { in: input.amenityIds } }, select: { id: true } })).map((amenity) => amenity.id));
  const ticked = input.amenityIds.filter((id) => known.has(id));
  const had = new Set(before.amenities.map((amenity) => amenity.id));
  if (ticked.length !== had.size || ticked.some((id) => !had.has(id))) {
    await tx.property.update({ where: { id: before.id }, data: { amenities: { set: ticked.map((id) => ({ id })) } } });
    notes.push(`Amenities: ${ticked.length} ticked`);
  }

  // Contacts, as sent.
  const contactKey = (contact: { name: string; role: string | null; email: string | null; phone: string | null }) =>
    [contact.name, contact.role ?? "", contact.email ?? "", contact.phone ?? ""].map((part) => part.trim()).join("|");
  const sentContacts = contacts.map((contact) => ({ name: contact.name.trim(), role: blank(contact.role), email: blank(contact.email), phone: blank(contact.phone) }));
  if (sentContacts.map(contactKey).sort().join("\n") !== before.contacts.map(contactKey).sort().join("\n")) {
    await tx.propertyContact.deleteMany({ where: { propertyId: before.id } });
    if (sentContacts.length) await tx.propertyContact.createMany({ data: sentContacts.map((contact) => ({ ...contact, propertyId: before.id })) });
    notes.push(`Contacts: ${sentContacts.map((contact) => contact.name).join(", ") || "none"}`);
  }

  const changes = [fieldChanges, ...notes].filter(Boolean).join("\n");
  // The team saving an unchanged form leaves no trace; the hotel sending one is still worth a line.
  if (changes || options.actorId === null) {
    await logAudit(tx, { actorId: options.actorId, entity: "Property", entityId: before.id, summary: options.summary, changes: changes || "Nothing changed" });
  }
}

export const propertyRouter = createTRPCRouter({
  /** Just names, for duplicate detection — a property list is too heavy to fetch on every keystroke. */
  listNames: protectedProcedure.query(({ ctx }) =>
    ctx.db.property.findMany({ select: { id: true, name: true } }),
  ),

  /**
   * Looks an address up on OpenStreetMap so a rep does not have to hunt down
   * coordinates by hand. Called from the server, not the browser, so the
   * request carries the User-Agent Nominatim's usage policy requires — and so
   * the endpoint it hits is not something the client has to know about.
   */
  /** Search Google Maps for a property or an address as it is typed (doc §3.1) — see ~/server/places. */
  placeSearch: protectedProcedure
    .input(z.object({ query: z.string().trim().min(3).max(200), sessionToken: z.string().max(100) }))
    .query(({ input }) => searchPlaces(input.query, input.sessionToken)),

  /** What Google Maps knows of the place picked. */
  placeDetails: protectedProcedure
    .input(z.object({ placeId: z.string().min(1).max(300), sessionToken: z.string().max(100) }))
    .mutation(({ input }) => placeDetails(input.placeId, input.sessionToken)),

  geocode: protectedProcedure
    .input(z.object({ address: z.string().optional(), city: z.string().optional(), country: z.string().optional() }))
    .mutation(({ input }) => geocode([input.address, input.city, input.country])),

  list: protectedProcedure
    .input(
      z
        .object({
          search: z.string().optional(),
          type: z.nativeEnum(PropertyType).optional(),
        })
        .default({}),
    )
    .query(({ ctx, input }) =>
      ctx.db.property.findMany({
        where: {
          type: input.type,
          ...(input.search
            ? {
                OR: [
                  { name: { contains: input.search, mode: "insensitive" } },
                  { city: { contains: input.search, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        orderBy: { name: "asc" },
        include: {
          ...detail,
          _count: { select: { scoutingEntries: true } },
        },
      }),
    ),

  byId: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const property = await ctx.db.property.findUnique({
        where: { id: input.id },
        include: {
          ...detail,
          scoutingEntries: { include: { event: true, _count: { select: { quotations: true } } } },
          _count: { select: { contracts: true, contractsAlsoCovering: true, photos: true, contractors: true, siteVisitUnits: true, documents: true } },
        },
      });
      if (!property) return null;
      // Each room category's rate for each event it is on, from the agreed rate or the quotations (doc §3.9).
      const rates = await eventRates(ctx.db, { propertyIds: [property.id] });
      return {
        ...property,
        eventRates: property.scoutingEntries.map((entry) => ({
          eventId: entry.eventId,
          eventName: entry.event.name,
          startDate: entry.event.startDate,
          endDate: entry.event.endDate,
          byCategory: Object.fromEntries(rates.get(entry.eventId) ?? []),
        })),
      };
    }),

  /** What a property being scouted looks like, among those we have (doc §3.1). */
  similar: protectedProcedure
    .input(
      z.object({
        name: z.string().max(300),
        address: z.string().max(500).optional(),
        latitude: z.number().nullable().optional(),
        longitude: z.number().nullable().optional(),
        excludeId: z.string().optional(),
      }),
    )
    .query(({ ctx, input }) => (input.name.trim().length < 3 && !input.address?.trim() ? [] : similarTo(ctx.db, input, input.excludeId))),

  create: protectedProcedure
    .input(propertyInput.extend({ confirmedDifferent: z.boolean().optional() }))
    .mutation(async ({ ctx, input }) => {
      const { amenityIds, categories, contacts, confirmedDifferent, ...property } = input;

      // The same hotel typed another way is refused too, unless the person
      // scouting it has said it is a different one (doc §3.1).
      if (!confirmedDifferent) {
        const alike = await similarTo(ctx.db, property);
        if (alike.length) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `This looks like ${alike[0]!.name}, which is already in the system (${alike[0]!.reason}). Use that one, or say it is a different property.`,
          });
        }
      }

      const duplicate = await ctx.db.property.findFirst({
        where: { name: { equals: property.name.trim(), mode: "insensitive" } },
        select: { id: true },
      });
      if (duplicate) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Cannot add duplicate property — a property with this name already exists.",
        });
      }

      return ctx.db.$transaction(async (tx) => {
        const created = await tx.property.create({
          data: {
            ...cleaned(property),
            scoutedById: ctx.session.user.id,
            amenities: { connect: amenityIds.map((id) => ({ id })) },
            categories: {
              create: categories.map(({ id: _unused, ...category }, index) => ({
                ...category,
                size: blank(category.size),
                notes: blank(category.notes),
                sortOrder: index,
              })),
            },
            contacts: {
              create: contacts.map((contact) => ({
                ...contact,
                email: blank(contact.email),
              })),
            },
          },
        });
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "Property",
          entityId: created.id,
          summary: "Added",
        });
        return created;
      });
    }),

  update: protectedProcedure
    .input(propertyInput.extend({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const { id, amenityIds, categories, contacts, ...property } = input;

      const duplicate = await ctx.db.property.findFirst({
        where: {
          id: { not: id },
          name: { equals: property.name.trim(), mode: "insensitive" },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Cannot add duplicate property — a property with this name already exists.",
        });
      }

      // Room slots — and every room-night on them — hang off a category, so a
      // category is edited in place, never replaced. Removing one that already
      // carries inventory would take the inventory with it, which is why it is
      // refused rather than done quietly.
      const existing = await ctx.db.roomCategory.findMany({
        where: { propertyId: id },
        include: {
          slots: {
            orderBy: { slotNumber: "desc" },
            // Only nights in use count (doc §3.6): an empty room is just a row on the sheet.
            include: {
              _count: {
                select: {
                  roomNights: {
                    where: {
                      OR: [
                        { acquisitionState: { in: ["IN_PROGRESS", "OPTION", "BOUGHT"] } },
                        { salesState: { in: ["BLOCKED", "SOLD"] } },
                        { requests: { some: {} } },
                      ],
                    },
                  },
                },
              },
            },
          },
        },
      });

      const keeping = new Set(
        categories.map((category) => category.id).filter(Boolean),
      );

      for (const category of existing) {
        const nights = category.slots.reduce(
          (sum, slot) => sum + slot._count.roomNights,
          0,
        );
        const highestSlot = category.slots[0]?.slotNumber ?? 0;

        if (!keeping.has(category.id) && nights > 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `"${category.name}" cannot be removed: ${nights} room-nights of inventory are booked against it. Release them first, or leave the category in place.`,
          });
        }

        // Invariant §4.5.3 — slot numbers may not exceed the category's count:
        // the empty rooms above it go, in the transaction below (trimRooms).
        void highestSlot;
      }

      const removing = existing
        .filter((category) => !keeping.has(category.id))
        .map((category) => category.id);
      // A coarse signal, not a field-level diff of every category — nested
      // structures aren't diffed in detail today (doc §4.9).
      const categoriesChanged =
        removing.length > 0 || categories.some((category) => !category.id);

      const [before, existingContacts] = await Promise.all([
        ctx.db.property.findUniqueOrThrow({ where: { id } }),
        ctx.db.propertyContact.findMany({ where: { propertyId: id } }),
      ]);
      // Contacts are always wholesale-replaced below, so "changed" is
      // compared as an order-independent set rather than assumed every time.
      const contactKey = (c: {
        name: string;
        role?: string | null;
        email?: string | null;
        phone?: string | null;
      }) => `${c.name}|${c.role ?? ""}|${c.email ?? ""}|${c.phone ?? ""}`;
      const existingContactKeys = new Set(existingContacts.map(contactKey));
      const incomingContactKeys = new Set(
        contacts.map((c) =>
          contactKey({ ...c, email: blank(c.email), role: blank(c.role), phone: blank(c.phone) }),
        ),
      );
      const contactsChanged =
        existingContactKeys.size !== incomingContactKeys.size ||
        [...existingContactKeys].some((key) => !incomingContactKeys.has(key));

      // Contacts carry nothing downstream, so they stay a wholesale replace.
      return ctx.db.$transaction(async (tx) => {
        await tx.roomCategory.deleteMany({ where: { id: { in: removing } } });
        await tx.propertyContact.deleteMany({ where: { propertyId: id } });

        for (const [index, category] of categories.entries()) {
          const { id: categoryId, ...fields } = category;
          // An emptied size or note is cleared, not left as it was.
          const data = { ...fields, size: blank(fields.size), notes: blank(fields.notes) };
          if (categoryId) {
            await trimRooms(tx, categoryId, data.unitCount, data.name);
            await tx.roomCategory.update({
              where: { id: categoryId },
              data: { ...data, sortOrder: index },
            });
          } else {
            await tx.roomCategory.create({
              data: { ...data, sortOrder: index, propertyId: id },
            });
          }
        }

        const updated = await tx.property.update({
          where: { id },
          data: {
            ...cleaned(property),
            amenities: { set: amenityIds.map((amenityId) => ({ id: amenityId })) },
            contacts: {
              create: contacts.map((contact) => ({
                ...contact,
                email: blank(contact.email),
              })),
            },
          },
        });

        await logFieldChanges(
          tx,
          { actorId: ctx.session.user.id, entity: "Property", entityId: id, summary: "Updated" },
          before,
          updated,
          [
            { key: "name", label: "Name" },
            { key: "type", label: "Type" },
            { key: "address", label: "Address" },
            { key: "city", label: "City" },
            { key: "country", label: "Country" },
            { key: "stars", label: "Stars" },
            { key: "totalRooms", label: "Total rooms" },
            { key: "website", label: "Website" },
            { key: "phone", label: "Phone" },
            { key: "notes", label: "Notes" },
            { key: "yearBuilt", label: "Year built" },
            { key: "providerId", label: "Provider" },
            ...propertyDetailFields,
            ...propertyServiceFields,
            ...contractingFields,
          ],
        );
        if (categoriesChanged) {
          await logAudit(tx, {
            actorId: ctx.session.user.id,
            entity: "Property",
            entityId: id,
            summary: "Room categories updated",
          });
        }
        if (contactsChanged) {
          await logAudit(tx, {
            actorId: ctx.session.user.id,
            entity: "Property",
            entityId: id,
            summary: "Contacts updated",
          });
        }

        return updated;
      });
    }),

  // --- Editing one card of the property's page in place (doc §3.9) -----------
  // Each saves only what its card shows, so editing contacts can never touch
  // room categories, and the same rules apply as on the full form.

  /** Save some of the property's own fields — whichever the card edited. */
  patch: protectedProcedure
    .input(
      propertyInput
        .omit({ amenityIds: true, categories: true, contacts: true })
        .partial()
        .extend({
          id: z.string(),
          // The full form's optional numbers, clearable from a card.
          latitude: z.number().min(-90).max(90).nullable().optional(),
          longitude: z.number().min(-180).max(180).nullable().optional(),
          yearBuilt: z.number().int().min(1000).max(2100).nullable().optional(),
          totalRooms: z.number().int().min(0).nullable().optional(),
          stars: z.number().int().min(1).max(5).nullable().optional(),
        }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...fields } = input;
      // Coordinates travel as a pair: both, or neither.
      if (fields.latitude !== undefined || fields.longitude !== undefined) {
        const hasLatitude = fields.latitude !== undefined && fields.latitude !== null;
        const hasLongitude = fields.longitude !== undefined && fields.longitude !== null;
        if (hasLatitude !== hasLongitude) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Give both a latitude and a longitude, or neither — one on its own cannot be put on the map.",
          });
        }
      }
      if (fields.name !== undefined) {
        const duplicate = await ctx.db.property.findFirst({
          where: { id: { not: id }, name: { equals: fields.name.trim(), mode: "insensitive" } },
          select: { id: true },
        });
        if (duplicate) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Cannot add duplicate property — a property with this name already exists." });
        }
      }
      // Only the keys the card sent are written; text is trimmed, and emptied
      // text is cleared rather than left as it was.
      const data: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(fields)) {
        if (value === undefined) continue;
        data[key] = (textKeys as readonly string[]).includes(key) ? blank(value as string) : value;
      }
      if ("providerId" in data) data.providerId = data.providerId || null;

      return ctx.db.$transaction(async (tx) => {
        const before = await tx.property.findUniqueOrThrow({ where: { id } });
        const updated = await tx.property.update({ where: { id }, data });
        await logFieldChanges(
          tx,
          { actorId: ctx.session.user.id, entity: "Property", entityId: id, summary: "Updated" },
          before,
          updated,
          [
            { key: "name", label: "Name" },
            { key: "address", label: "Address" },
            { key: "city", label: "City" },
            { key: "country", label: "Country" },
            { key: "stars", label: "Stars" },
            { key: "totalRooms", label: "Total rooms" },
            { key: "website", label: "Website" },
            { key: "phone", label: "Phone" },
            { key: "notes", label: "Notes" },
            { key: "yearBuilt", label: "Year built" },
            { key: "providerId", label: "Provider" },
            ...propertyDetailFields,
            ...propertyServiceFields,
            ...contractingFields,
          ],
        );
        return updated;
      });
    }),

  // --- The hotel fills in its contracting details by link (doc §3.9) ---------

  /** A link for the hotel to fill in its contracting details; a new one replaces the old. */
  makeContractingLink: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const updated = await ctx.db.property.update({
      where: { id: input.id },
      data: { contractingToken: randomBytes(24).toString("base64url"), contractingLinkMadeAt: new Date(), contractingLinkMadeById: ctx.session.user.id },
      select: { contractingToken: true },
    });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.id, summary: "Contracting details link made" });
    return updated;
  }),

  switchOffContractingLink: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    await ctx.db.property.update({ where: { id: input.id }, data: { contractingToken: null } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.id, summary: "Contracting details link switched off" });
    return { ok: true };
  }),

  /**
   * The hotel's own form, by its link only (doc §3.9): everything we keep
   * about the property but rates and contracting details — to check, correct
   * or complete.
   */
  detailsForm: publicProcedure.input(z.object({ token: z.string().min(20).max(100) })).query(async ({ ctx, input }) => {
    const property = await ctx.db.property.findUnique({ where: { contractingToken: input.token }, include: formInclude });
    if (!property) throw new TRPCError({ code: "NOT_FOUND", message: "This link is not in use any more." });
    return detailsFormData(ctx.db, property, false);
  }),

  /** The same form for the team, in a popup on the hotel contact task — contracting details included. */
  teamDetailsForm: protectedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const property = await ctx.db.property.findUniqueOrThrow({ where: { id: input.id }, include: formInclude });
    return detailsFormData(ctx.db, property, true);
  }),

  /**
   * The hotel sends its details: they land on the property — room categories
   * changed or added (never removed), amenities and contacts as sent — every
   * change in its Log, and whoever sent the link is told.
   */
  submitDetails: publicProcedure.input(detailsInput.extend({ token: z.string().min(20).max(100) })).mutation(async ({ ctx, input }) => {
    await ctx.db.$transaction(async (tx) => {
      const before = await tx.property.findUnique({ where: { contractingToken: input.token }, include: applyInclude });
      if (!before) throw new TRPCError({ code: "NOT_FOUND", message: "This link is not in use any more." });
      await applyDetails(tx, before, input, { actorId: null, summary: "Details sent by the hotel, through its form", contracting: false });
      await notify(tx, {
        to: [before.contractingLinkMadeById],
        actorId: null,
        kind: "PROPERTY_CONTRACTING_SENT",
        title: `${before.name} sent its details`,
        link: `/properties/${before.id}`,
      });
    });
    await deliverImmediate(ctx.db);
    return { ok: true };
  }),

  /** The team saves the same form, from the hotel contact task. */
  saveDetails: protectedProcedure.input(detailsInput.extend({ id: z.string() })).mutation(async ({ ctx, input }) => {
    await ctx.db.$transaction(async (tx) => {
      const before = await tx.property.findUniqueOrThrow({ where: { id: input.id }, include: applyInclude });
      await applyDetails(tx, before, input, { actorId: ctx.session.user.id, summary: "Details updated with the hotel details form", contracting: true });
    });
    return { ok: true };
  }),

  /** Fill in its phone, email and website from Google Maps and its own website, where empty (doc §4.11). */
  findContacts: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ ctx, input }) => findContacts(ctx.db, input.id, ctx.session.user.id)),

  setAmenities: protectedProcedure
    .input(z.object({ id: z.string(), amenityIds: z.array(z.string()) }))
    .mutation(async ({ ctx, input }) => {
      const updated = await ctx.db.property.update({
        where: { id: input.id },
        data: { amenities: { set: input.amenityIds.map((amenityId) => ({ id: amenityId })) } },
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.id, summary: "Amenities updated" });
      return updated;
    }),

  /**
   * One person at the property, added — or, the same person again (same email, else same
   * name), their details filled in — without touching the others (the owner 2026-12-08: Claude
   * adds contacts to properties and providers, not just clients).
   */
  addContact: protectedProcedure
    .input(
      z.object({
        propertyId: z.string(),
        name: z.string().trim().min(1, "A contact needs a name.").max(200),
        role: z.string().max(200).optional(),
        email: z.string().email("That email address does not look right.").optional().or(z.literal("")),
        phone: z.string().max(100).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const owner = await tx.property.findUnique({ where: { id: input.propertyId }, select: { id: true } });
        if (!owner) throw new TRPCError({ code: "NOT_FOUND", message: "That property no longer exists." });
        const email = blank(input.email);
        const existing = await tx.propertyContact.findFirst({
          where: { propertyId: owner.id, OR: [...(email ? [{ email: { equals: email, mode: "insensitive" as const } }] : []), { name: { equals: input.name.trim(), mode: "insensitive" as const } }] },
        });
        const given = { role: blank(input.role), email, phone: blank(input.phone) };
        const contact = existing
          ? await tx.propertyContact.update({
              where: { id: existing.id },
              // The same name written differently keeps how it was written; found by email, it takes the new one.
              data: { name: existing.name.toLowerCase() === input.name.trim().toLowerCase() ? existing.name : input.name.trim(), ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== null)) },
            })
          : await tx.propertyContact.create({ data: { propertyId: owner.id, name: input.name.trim(), ...given } });
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "Property",
          entityId: owner.id,
          summary: `Contact ${existing ? "updated" : "added"}: ${contact.name}`,
          changes: [contact.role, contact.email, contact.phone].filter(Boolean).join(" · ") || null,
        });
        return { contact, added: !existing };
      }),
    ),

  /**
   * Every hotel-side contact already in the system — on any property or provider — to pick
   * from instead of typing one again (the team, 2026-12-15: "can we choose a contact from the
   * existing list?"). One line per person, matched by email (or name and phone); those of this
   * property's provider and its other properties first.
   */
  contactDirectory: protectedProcedure.input(z.object({ propertyId: z.string() })).query(async ({ ctx, input }) => {
    const self = await ctx.db.property.findUnique({ where: { id: input.propertyId }, select: { providerId: true } });
    const [onProperties, onProviders] = await Promise.all([
      ctx.db.propertyContact.findMany({
        where: { propertyId: { not: input.propertyId } },
        select: { id: true, name: true, role: true, email: true, phone: true, property: { select: { name: true, providerId: true } } },
      }),
      ctx.db.providerContact.findMany({ select: { id: true, name: true, role: true, email: true, phone: true, provider: { select: { id: true, name: true } } } }),
    ]);
    const all = [
      ...onProviders.map((contact) => ({ ...contact, at: contact.provider.name, near: contact.provider.id === self?.providerId })),
      ...onProperties.map((contact) => ({ ...contact, at: contact.property.name, near: Boolean(self?.providerId) && contact.property.providerId === self?.providerId })),
    ];
    const seen = new Map<string, (typeof all)[number] & { places: string[] }>();
    for (const contact of all) {
      const key = contact.email?.trim().toLowerCase() || `${contact.name.trim().toLowerCase()}|${(contact.phone ?? "").replace(/\D/g, "")}`;
      const known = seen.get(key);
      if (known) {
        if (!known.places.includes(contact.at)) known.places.push(contact.at);
        known.near ||= contact.near;
        known.role ??= contact.role;
        known.phone ??= contact.phone;
      } else seen.set(key, { ...contact, places: [contact.at] });
    }
    return [...seen.values()]
      .sort((a, b) => Number(b.near) - Number(a.near) || a.name.localeCompare(b.name))
      .map((contact) => ({
        id: contact.id,
        name: contact.name,
        role: contact.role,
        email: contact.email,
        phone: contact.phone,
        places: contact.places,
        near: contact.near,
      }));
  }),

  setContacts: protectedProcedure
    .input(z.object({ id: z.string(), contacts: z.array(contactInput) }))
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        await tx.propertyContact.deleteMany({ where: { propertyId: input.id } });
        await tx.propertyContact.createMany({
          data: input.contacts
            .filter((contact) => contact.name.trim())
            .map((contact) => ({
              propertyId: input.id,
              name: contact.name.trim(),
              role: blank(contact.role),
              email: blank(contact.email),
              phone: blank(contact.phone),
            })),
        });
        await logAudit(tx, { actorId: ctx.session.user.id, entity: "Property", entityId: input.id, summary: "Contacts updated" });
      }),
    ),

  /**
   * Add a room category, or change one, from the property's page. The same
   * rule as the full form: a room count cannot drop below the highest room
   * number already in inventory (invariant §4.5.3).
   */
  saveCategory: protectedProcedure
    .input(z.object({ propertyId: z.string(), category: categoryInput }))
    .mutation(async ({ ctx, input }) => {
      const { id, ...fields } = input.category;
      const data = {
        ...fields,
        name: fields.name.trim(),
        // Left out means unchanged; sent empty means cleared.
        bedConfiguration: fields.bedConfiguration === undefined ? undefined : blank(fields.bedConfiguration),
        size: blank(fields.size),
        notes: blank(fields.notes),
      };
      if (id) {
        // Lowered: the empty rooms above the new count go; one in use stops it, named (doc §3.6).
        const updated = await ctx.db.$transaction(async (tx) => {
          await trimRooms(tx, id, data.unitCount, data.name);
          return tx.roomCategory.update({ where: { id }, data });
        });
        await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.propertyId, summary: "Room categories updated" });
        return updated;
      }
      const last = await ctx.db.roomCategory.aggregate({
        where: { propertyId: input.propertyId },
        _max: { sortOrder: true },
      });
      const created = await ctx.db.roomCategory.create({
        data: { ...data, propertyId: input.propertyId, sortOrder: (last._max.sortOrder ?? -1) + 1 },
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.propertyId, summary: "Room categories updated" });
      return created;
    }),

  /**
   * Change a room type's number of rooms straight from the inventory sheet
   * (doc §4.8; Ami's feedback, 2026-10-25). More adds empty rooms; fewer
   * removes the empty ones from the top — refused, naming them, if any is in use.
   */
  setRoomCount: protectedProcedure
    .input(z.object({ categoryId: z.string(), unitCount: z.number().int().min(0).max(5000) }))
    .mutation(async ({ ctx, input }) => {
      const category = await ctx.db.roomCategory.findUniqueOrThrow({ where: { id: input.categoryId }, select: { name: true, unitCount: true, propertyId: true } });
      if (category.unitCount === input.unitCount) return;
      await ctx.db.$transaction(async (tx) => {
        await trimRooms(tx, input.categoryId, input.unitCount, category.name);
        await tx.roomCategory.update({ where: { id: input.categoryId }, data: { unitCount: input.unitCount } });
      });
      await logAudit(ctx.db, {
        actorId: ctx.session.user.id,
        entity: "Property",
        entityId: category.propertyId,
        summary: `${category.name}: ${category.unitCount} → ${input.unitCount} rooms`,
      });
    }),

  /**
   * Move a room category up or down among the property's own (the owner, 2026-12-18: "the ability to
   * move room categories up and down within the property"). The order is the one the property page,
   * the stock sheet, rate cards, quotations and rooming lists use.
   */
  moveCategory: protectedProcedure
    .input(z.object({ id: z.string(), direction: z.enum(["up", "down"]) }))
    .mutation(async ({ ctx, input }) => {
      const category = await ctx.db.roomCategory.findUniqueOrThrow({ where: { id: input.id }, select: { propertyId: true, name: true } });
      const all = await ctx.db.roomCategory.findMany({ where: { propertyId: category.propertyId }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true } });
      const at = all.findIndex((one) => one.id === input.id);
      const to = input.direction === "up" ? at - 1 : at + 1;
      if (to < 0 || to >= all.length) return;
      [all[at], all[to]] = [all[to]!, all[at]!];
      // Numbered afresh, so two with the same number (older ones) settle too.
      await ctx.db.$transaction(all.map((one, index) => ctx.db.roomCategory.update({ where: { id: one.id }, data: { sortOrder: index } })));
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: category.propertyId, summary: `Room category moved ${input.direction}: ${category.name}` });
    }),

  /** Remove a room category — refused, naming the rooms, while any is in use (doc §3.6). */
  removeCategory: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const category = await ctx.db.roomCategory.findUniqueOrThrow({ where: { id: input.id }, select: { name: true, propertyId: true } });
      await ctx.db.$transaction(async (tx) => {
        await trimRooms(tx, input.id, 0, category.name);
        await tx.roomCategory.delete({ where: { id: input.id } });
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: category.propertyId, summary: `Room category removed: ${category.name}` });
    }),

  /**
   * Merge one room type into another at the same property (doc §3.6, the owner 2026-12-18: "rename,
   * merge or delete" room types through Claude). Its rooms join the other's after its own, keeping
   * their place among themselves (room #2 of four becomes #2 after the other's rooms) and everything
   * on them — nights, guests, inspections; its quotations, rate-card and offer lines, photos and
   * operations details move across; then it is gone. Refused between rooms and parking, and where
   * both types have different rates or contract statuses agreed on the same event — those are
   * settled first, by hand.
   */
  mergeCategories: protectedProcedure
    .input(z.object({ fromId: z.string(), intoId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      if (input.fromId === input.intoId) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose two different room types." });
      return ctx.db.$transaction(
        async (tx) => {
          const pick = { id: true, name: true, kind: true, propertyId: true, unitCount: true, checklist: true } as const;
          const [from, into] = await Promise.all([
            tx.roomCategory.findUniqueOrThrow({ where: { id: input.fromId }, select: pick }),
            tx.roomCategory.findUniqueOrThrow({ where: { id: input.intoId }, select: pick }),
          ]);
          if (from.propertyId !== into.propertyId) throw new TRPCError({ code: "BAD_REQUEST", message: "Both room types must be at the same property." });
          if (from.kind !== into.kind) throw new TRPCError({ code: "BAD_REQUEST", message: `"${from.name}" and "${into.name}" are not the same kind (rooms, parking, meeting room) — they cannot be merged.` });

          // Rates agreed per event: one per type and event. Where both have one, they must agree.
          const [fromRates, intoRates] = await Promise.all([
            tx.categoryContract.findMany({ where: { categoryId: from.id }, include: { scoutingEntry: { select: { event: { select: { name: true } } } } } }),
            tx.categoryContract.findMany({ where: { categoryId: into.id } }),
          ]);
          const clashes: string[] = [];
          for (const rate of fromRates) {
            const theirs = intoRates.find((other) => other.scoutingEntryId === rate.scoutingEntryId);
            if (!theirs) continue;
            const differs =
              (rate.ratePerNightCents != null && theirs.ratePerNightCents != null && (rate.ratePerNightCents !== theirs.ratePerNightCents || rate.rateCurrency !== theirs.rateCurrency)) ||
              (rate.status !== "NOT_STARTED" && theirs.status !== "NOT_STARTED" && rate.status !== theirs.status);
            if (differs) clashes.push(rate.scoutingEntry.event.name);
          }
          if (clashes.length) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `Nothing was changed. "${from.name}" and "${into.name}" have different rates or contract statuses agreed for ${clashes.join(", ")} — make them the same on the property's Contracting tab first.`,
            });
          }
          for (const rate of fromRates) {
            const theirs = intoRates.find((other) => other.scoutingEntryId === rate.scoutingEntryId);
            if (!theirs) {
              await tx.categoryContract.update({ where: { id: rate.id }, data: { categoryId: into.id } });
              continue;
            }
            // Both have one and they agree: the merged type keeps what either had filled in.
            await tx.categoryContract.update({
              where: { id: theirs.id },
              data: {
                status: theirs.status === "NOT_STARTED" ? rate.status : theirs.status,
                ratePerNightCents: theirs.ratePerNightCents ?? rate.ratePerNightCents,
                rateCurrency: theirs.rateCurrency ?? rate.rateCurrency,
                rateIncludes: theirs.rateIncludes.length ? theirs.rateIncludes : rate.rateIncludes,
                rateIncludesOther: theirs.rateIncludesOther ?? rate.rateIncludesOther,
                cleaning: theirs.cleaning ?? rate.cleaning,
                cleaningOther: theirs.cleaningOther ?? rate.cleaningOther,
                totBasisPoints: theirs.totBasisPoints ?? rate.totBasisPoints,
                otherTaxes: theirs.otherTaxes ?? rate.otherTaxes,
                applicablePeriod: theirs.applicablePeriod ?? rate.applicablePeriod,
              },
            });
            await tx.categoryContract.delete({ where: { id: rate.id } });
          }

          // Its rooms go after the other's own, in their own order.
          const top = await tx.roomSlot.aggregate({ where: { categoryId: into.id }, _max: { slotNumber: true } });
          const base = Math.max(into.unitCount, top._max.slotNumber ?? 0);
          const slots = await tx.roomSlot.findMany({ where: { categoryId: from.id }, select: { id: true, slotNumber: true } });
          for (const slot of slots) await tx.roomSlot.update({ where: { id: slot.id }, data: { categoryId: into.id, slotNumber: base + slot.slotNumber } });
          const fromTop = Math.max(from.unitCount, ...slots.map((slot) => slot.slotNumber), 0);

          const moved = { categoryId: into.id };
          const where = { categoryId: from.id };
          await tx.quotationLine.updateMany({ where, data: moved });
          await tx.rateCardLine.updateMany({ where, data: moved });
          await tx.offerLine.updateMany({ where, data: moved });
          await tx.propertyPhoto.updateMany({ where, data: moved });
          await tx.opsDetail.updateMany({ where, data: moved });
          await tx.checklistSuggestion.updateMany({ where, data: moved });

          await tx.roomCategory.update({
            where: { id: into.id },
            data: { unitCount: base + fromTop, ...(into.checklist == null && from.checklist != null && { checklist: from.checklist }) },
          });
          await tx.roomCategory.delete({ where: { id: from.id } });
          await logAudit(tx, {
            actorId: ctx.session.user.id,
            entity: "Property",
            entityId: into.propertyId,
            summary: `Room types merged: ${from.name} → ${into.name}`,
            changes: `${slots.length} ${slots.length === 1 ? "room" : "rooms"} moved across, now #${base + 1}–#${base + fromTop} of ${into.name}`,
          });
          return { name: into.name, rooms: base + fromTop, roomsMoved: slots.length, renumbered: slots.length ? `#${base + 1}–#${base + fromTop}` : null };
        },
        { timeout: 60_000 },
      );
    }),

  // --- Documents (doc §3.14, 2026-12-10) ----------------------------------------

  /** Its documents — our old proposals, what it sent us — the newest first. */
  documents: protectedProcedure.input(z.object({ propertyId: z.string() })).query(({ ctx, input }) =>
    ctx.db.propertyDocument.findMany({
      where: { propertyId: input.propertyId },
      orderBy: { createdAt: "desc" },
      include: { addedBy: { select: { id: true, name: true, email: true } }, event: { select: { id: true, name: true } } },
    }),
  ),

  addDocument: protectedProcedure
    .input(
      z.object({
        propertyId: z.string(),
        kind: z.enum(["OUR_PROPOSAL", "THEIR_PROPOSAL", "PROPERTY_INFO", "OTHER"]),
        url: z
          .string()
          .trim()
          .min(1, FILE_LINK_MESSAGE)
          .max(2000)
          .transform((url) => (isStoredLink(url) || /^https?:\/\//i.test(url) ? url : `https://${url}`))
          .refine(isFileLink, FILE_LINK_MESSAGE),
        name: z.string().trim().min(1, "Give it a name.").max(300),
        note: z.string().trim().max(2000).optional(),
        eventId: z.string().nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const document = await ctx.db.propertyDocument.create({
        data: { propertyId: input.propertyId, kind: input.kind, url: input.url, name: input.name, note: input.note || null, eventId: input.eventId ?? null, addedById: ctx.session.user.id },
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: input.propertyId, summary: `Document added: ${input.name}` });
      return document;
    }),

  updateDocument: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        kind: z.enum(["OUR_PROPOSAL", "THEIR_PROPOSAL", "PROPERTY_INFO", "OTHER"]),
        name: z.string().trim().min(1, "Give it a name.").max(300),
        note: z.string().trim().max(2000).optional(),
        eventId: z.string().nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const document = await ctx.db.propertyDocument.update({
        where: { id: input.id },
        data: { kind: input.kind, name: input.name, note: input.note || null, eventId: input.eventId ?? null },
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: document.propertyId, summary: `Document changed: ${document.name}` });
      return document;
    }),

  /** Take a document off; an uploaded file is deleted from the store too. */
  removeDocument: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const document = await ctx.db.propertyDocument.delete({ where: { id: input.id } });
    if (isStoredLink(document.url)) {
      const fileId = document.url.slice(STORED_PREFIX.length).split("/")[0] ?? "";
      const still = await ctx.db.propertyDocument.count({ where: { url: { startsWith: `${STORED_PREFIX}${fileId}/` } } });
      const file = still ? null : await ctx.db.storedFile.findUnique({ where: { id: fileId } });
      if (file) {
        await ctx.db.storedFile.delete({ where: { id: file.id } });
        await deleteStored([file.pathname]);
      }
    }
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: document.propertyId, summary: `Document removed: ${document.name}` });
  }),

  remove: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      // Deleting the property here removes it from the shared library for
      // every event, not just one — so it is refused while anything still
      // depends on it, rather than silently taking those events' lists and
      // inventory down with it.
      const [scoutingCount, categories] = await Promise.all([
        ctx.db.scoutingEntry.count({ where: { propertyId: input.id } }),
        ctx.db.roomCategory.findMany({
          where: { propertyId: input.id },
          include: { slots: { include: { _count: { select: { roomNights: true } } } } },
        }),
      ]);

      if (scoutingCount > 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `This property is still on ${scoutingCount === 1 ? "an event's" : `${scoutingCount} events'`} scouting list. Remove it from every list first.`,
        });
      }

      const nights = categories.reduce(
        (sum, category) =>
          sum +
          category.slots.reduce((s, slot) => s + slot._count.roomNights, 0),
        0,
      );
      if (nights > 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "This property carries booked inventory and cannot be deleted.",
        });
      }

      return ctx.db.$transaction(async (tx) => {
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "Property",
          entityId: input.id,
          summary: "Deleted",
        });
        return tx.property.delete({ where: { id: input.id } });
      });
    }),
});
