import { ContactOutcome, Priority, TaskStatus, type Prisma } from "generated/prisma";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { priorityLabels } from "~/lib/clients";
import { parseDay } from "~/lib/dates";
import { nightsBetween, today } from "~/lib/dates";
import { formatDate, formatRange } from "~/lib/format";
import { contactOutcomeLabels, taskStatusLabels } from "~/lib/tasks";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { actingVia, diffFields, logAudit } from "~/server/audit";
import { settleDefectForTask, settleInspectionForTask } from "~/server/inspections";
import { deleteStored, storedFile, taskFilePrefix } from "~/server/files";
import { GET_RATE } from "~/server/get-rate";
import { visibleTo } from "~/server/private-tasks";
import { placeInColumn } from "~/lib/task-order";
import { ensureHotelContactTask, HOTEL_CONTACT, hotelContactItems } from "~/server/hotel-contact";
import { deliverImmediate, mentionedIn, notify, plainMentions } from "~/server/notify";
import { isApartmentLike } from "~/lib/scouting";

/**
 * Tasks (doc §2.8): a board of work everyone can see — who asked for it, who
 * completes it, by when, and what it is about. Each type will get its own
 * workflow later; for now a task moves Backlog → To do → In progress → Done.
 *
 * A private task is seen by its maker alone, on their private board: every
 * read here asks `visibleTo`, and anything done to one asks `guard` first.
 */


/** Someone else's private task does not exist, as far as this person can tell. */
async function guard(db: Prisma.TransactionClient, taskId: string, userId: string) {
  const task = await db.task.findUnique({ where: { id: taskId }, select: { private: true, createdById: true } });
  if (!task || (task.private && task.createdById !== userId)) throw new TRPCError({ code: "NOT_FOUND", message: "This task no longer exists." });
  return task;
}

const person = { select: { id: true, name: true, email: true, image: true } } as const;
/** A Kanban column's order: new (unplaced) cards on top, then as the team placed them, then by deadline. */
const boardOrderBy = [{ boardOrder: { sort: "asc", nulls: "first" } }, { deadline: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }] satisfies Prisma.TaskOrderByWithRelationInput[];

const include = {
  type: { select: { id: true, name: true } },
  assignees: person,
  requestedBy: person,
  createdBy: person,
  event: { select: { id: true, name: true } },
  property: { select: { id: true, name: true } },
  client: { select: { id: true, name: true, shortName: true } },
  salesRequest: { select: { id: true, client: { select: { name: true } } } },
  contractor: { select: { id: true, name: true, eventId: true } },
  partner: { select: { id: true, name: true, eventId: true } },
  /** The inspection it is for, or the defect it fixes (doc §6.10) — opened from the task. */
  inspection: { select: { id: true, status: true } },
  defect: { select: { inspectionId: true } },
  _count: { select: { comments: true } },
} satisfies Prisma.TaskInclude;

const optionalDay = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "That date does not look right");
const blank = (value: string | undefined | null) => (value?.trim() ? value.trim() : null);

const taskInput = z.object({
  title: z.string().trim().min(1, "Say what the task is").max(300),
  details: z.string().max(10_000).optional(),
  status: z.nativeEnum(TaskStatus).optional(),
  priority: z.nativeEnum(Priority).nullable().optional(),
  deadline: optionalDay.optional(),
  /** The day it starts: off the board until then (2026-12-07). Empty clears it. */
  startOn: optionalDay.optional(),
  typeId: z.string().nullable().optional(),
  assigneeIds: z.array(z.string()).max(50).optional(),
  requestedById: z.string().nullable().optional(),
  eventId: z.string().nullable().optional(),
  propertyId: z.string().nullable().optional(),
  clientId: z.string().nullable().optional(),
  salesRequestId: z.string().nullable().optional(),
  /** A furniture, cleaning… contractor it is about (doc §3.11). */
  contractorId: z.string().nullable().optional(),
  /** A city, tourism or other partner office it is about (doc §3.15). */
  partnerId: z.string().nullable().optional(),
  /** Only its maker sees it (doc §2.8). A private task can be moved to the team board, not back. */
  private: z.boolean().optional(),
});

type Loaded = Prisma.TaskGetPayload<{ include: typeof include }>;

/** What a task's history says about it, field by field. */
const readable = (task: Loaded) => ({
  title: task.title,
  details: task.details,
  status: taskStatusLabels[task.status],
  priority: task.priority ? priorityLabels[task.priority] : null,
  deadline: task.deadline ? formatDate(task.deadline) : null,
  startOn: task.startOn ? formatDate(task.startOn) : null,
  type: task.type?.name ?? null,
  assignees: task.assignees.map((user) => user.name ?? user.email).join(", ") || null,
  requestedBy: task.requestedBy ? (task.requestedBy.name ?? task.requestedBy.email) : null,
  event: task.event?.name ?? null,
  property: task.property?.name ?? null,
  client: task.client?.name ?? null,
  salesRequest: task.salesRequest ? `${task.salesRequest.client.name}'s request` : null,
  contractor: task.contractor?.name ?? null,
  partner: task.partner?.name ?? null,
});
const historyFields = [
  { key: "title", label: "Task" },
  { key: "details", label: "Details" },
  { key: "status", label: "Status" },
  { key: "priority", label: "Priority" },
  { key: "deadline", label: "Deadline" },
  { key: "startOn", label: "Starts" },
  { key: "type", label: "Type" },
  { key: "assignees", label: "To complete" },
  { key: "requestedBy", label: "Requested by" },
  { key: "event", label: "Event" },
  { key: "property", label: "Property" },
  { key: "client", label: "Client" },
  { key: "salesRequest", label: "Sales request" },
  { key: "contractor", label: "Contractor" },
  { key: "partner", label: "Partner" },
] as const;

/** A sales request ties the task to its client and event as well, unless they were said. */
async function links(db: Prisma.TransactionClient, input: z.infer<typeof taskInput>) {
  if (!input.salesRequestId) return {};
  const request = await db.salesRequest.findUnique({ where: { id: input.salesRequestId }, select: { clientId: true, eventId: true } });
  if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "That sales request no longer exists." });
  return {
    ...(input.clientId === undefined || input.clientId === null ? { clientId: request.clientId } : {}),
    ...((input.eventId === undefined || input.eventId === null) && request.eventId ? { eventId: request.eventId } : {}),
  };
}

function dataFrom(input: z.infer<typeof taskInput>) {
  return {
    ...(input.title !== undefined && { title: input.title }),
    ...(input.details !== undefined && { details: blank(input.details) }),
    ...(input.priority !== undefined && { priority: input.priority }),
    ...(input.deadline !== undefined && { deadline: input.deadline ? parseDay(input.deadline) : null }),
    ...(input.startOn !== undefined && { startOn: input.startOn ? parseDay(input.startOn) : null }),
    ...(input.typeId !== undefined && { typeId: input.typeId }),
    ...(input.requestedById !== undefined && { requestedById: input.requestedById }),
    ...(input.eventId !== undefined && { eventId: input.eventId }),
    ...(input.propertyId !== undefined && { propertyId: input.propertyId }),
    ...(input.clientId !== undefined && { clientId: input.clientId }),
    ...(input.salesRequestId !== undefined && { salesRequestId: input.salesRequestId }),
    ...(input.contractorId !== undefined && { contractorId: input.contractorId }),
    ...(input.partnerId !== undefined && { partnerId: input.partnerId }),
  };
}

/** "Brandon" — who did it, as a notification says it. */
const firstNameOf = (user: { name?: string | null; email?: string | null }) => (user.name ?? user.email ?? "Someone").split(" ")[0]!;

export const taskRouter = createTRPCRouter({
  /** The board: every task, filtered. Open ones first by deadline, then the newest. */
  list: protectedProcedure
    .input(
      z
        .object({
          search: z.string().optional(),
          status: z.nativeEnum(TaskStatus).optional(),
          assigneeId: z.string().optional(),
          requestedById: z.string().optional(),
          priority: z.nativeEnum(Priority).optional(),
          typeId: z.string().optional(),
          eventId: z.string().optional(),
          propertyId: z.string().optional(),
          clientId: z.string().optional(),
          salesRequestId: z.string().optional(),
          contractorId: z.string().optional(),
          partnerId: z.string().optional(),
          /** Leave out what was finished more than this many days ago. */
          doneWithinDays: z.number().int().min(1).max(3650).optional(),
          /** The team board (no private tasks), or your private board. Left out: everything you may see. */
          board: z.enum(["team", "private"]).optional(),
        })
        .default({}),
    )
    .query(({ ctx, input }) => {
      const search = input.search?.trim();
      const doneSince = input.doneWithinDays ? new Date(Date.now() - input.doneWithinDays * 86_400_000) : null;
      return ctx.db.task.findMany({
        where: {
          status: input.status,
          priority: input.priority,
          typeId: input.typeId,
          eventId: input.eventId,
          propertyId: input.propertyId,
          clientId: input.clientId,
          salesRequestId: input.salesRequestId,
          contractorId: input.contractorId,
          partnerId: input.partnerId,
          requestedById: input.requestedById,
          ...(input.assigneeId && { assignees: { some: { id: input.assigneeId } } }),
          AND: [
            input.board === "team" ? { private: false } : input.board === "private" ? { private: true, createdById: ctx.session.user.id } : visibleTo(ctx.session.user.id),
            ...(search
              ? [{ OR: [{ title: { contains: search, mode: "insensitive" as const } }, { details: { contains: search, mode: "insensitive" as const } }] }]
              : []),
            ...(doneSince ? [{ OR: [{ status: { not: "DONE" as const } }, { doneAt: { gte: doneSince } }] }] : []),
          ],
        },
        include,
        orderBy: boardOrderBy,
        take: 500,
      });
    }),

  /**
   * A hotel contact task's checklist (doc §4.11): what has been gathered about
   * the property for the event so far, read from where it is kept — the
   * property itself, its terms for the event and its quotations. Nothing is
   * ticked by hand, and the task is never closed on its own.
   */
  gathering: protectedProcedure.input(z.object({ propertyId: z.string(), eventId: z.string() })).query(async ({ ctx, input }) => {
    const property = await ctx.db.property.findUniqueOrThrow({
      where: { id: input.propertyId },
      select: {
        type: true,
        name: true,
        address: true,
        city: true,
        country: true,
        phone: true,
        website: true,
        generalEmail: true,
        contacts: { select: { id: true, name: true, role: true, email: true, phone: true } },
        categories: { select: { unitCount: true, capacity: true, bedConfiguration: true, bedrooms: true, size: true } },
        _count: { select: { amenities: true } },
      },
    });
    const entry = await ctx.db.scoutingEntry.findUnique({
      where: { eventId_propertyId: { eventId: input.eventId, propertyId: input.propertyId } },
      select: {
        id: true,
        ratesInclude: true,
        paymentTerms: true,
        cancellationTerms: true,
        extraCosts: true,
        quotations: {
          select: {
            paymentTerms: true,
            cancellationTerms: true,
            rateIncludes: true,
            rateIncludesOther: true,
            cleaning: true,
            otherTaxes: true,
            agreementOn: true,
            _count: { select: { lines: true, payments: true, cancellations: true, taxes: true } },
          },
        },
        categoryContracts: {
          select: { ratePerNightCents: true, rateIncludes: true, rateIncludesOther: true, cleaning: true, totBasisPoints: true, otherTaxes: true },
        },
      },
    });
    const quotes = entry?.quotations ?? [];
    const rates = entry?.categoryContracts ?? [];
    const categories = property.categories;
    const units = categories.reduce((sum, category) => sum + category.unitCount, 0);
    const detailed = categories.filter((category) => (isApartmentLike(property.type) ? category.bedrooms !== null : Boolean(category.bedConfiguration?.trim()))).length;
    const has = (value: string | null | undefined) => Boolean(value?.trim());
    const includes = [...quotes, ...rates].some((rate) => rate.rateIncludes.length > 0 || has(rate.rateIncludesOther) || rate.cleaning !== null);
    const extras = quotes.some((quote) => quote._count.taxes > 0 || has(quote.otherTaxes)) || rates.some((rate) => rate.totBasisPoints !== null || has(rate.otherTaxes));
    const pricedQuotes = quotes.filter((quote) => quote._count.lines > 0).length;
    const pricedCategories = rates.filter((rate) => rate.ratePerNightCents !== null).length;

    const items: { key: (typeof hotelContactItems)[number]["key"]; ok: boolean; text: string }[] = [
      {
        key: "categories",
        ok: categories.length > 0 && categories.every((category) => category.unitCount > 0),
        text: categories.length ? `${categories.length} ${categories.length === 1 ? "category" : "categories"}, ${units} units` : "None yet",
      },
      {
        key: "details",
        ok: categories.length > 0 && detailed === categories.length,
        text: categories.length ? `${detailed} of ${categories.length} with their ${isApartmentLike(property.type) ? "bedrooms" : "beds"}` : "Once there are categories",
      },
      { key: "amenities", ok: property._count.amenities > 0, text: property._count.amenities ? `${property._count.amenities} recorded` : "None yet" },
      { key: "paymentTerms", ok: has(entry?.paymentTerms) || quotes.some((quote) => has(quote.paymentTerms) || quote._count.payments > 0), text: "" },
      { key: "cancellationTerms", ok: has(entry?.cancellationTerms) || quotes.some((quote) => has(quote.cancellationTerms) || quote._count.cancellations > 0), text: "" },
      {
        key: "rate",
        ok: pricedQuotes > 0 || pricedCategories > 0,
        text: pricedQuotes ? `${pricedQuotes} ${pricedQuotes === 1 ? "quotation" : "quotations"}` : pricedCategories ? `Set for ${pricedCategories} ${pricedCategories === 1 ? "category" : "categories"}` : "No quotation yet",
      },
      { key: "included", ok: has(entry?.ratesInclude) || includes, text: "" },
      { key: "extraCosts", ok: has(entry?.extraCosts) || extras, text: "" },
      {
        key: "agreement",
        ok: quotes.some((quote) => quote.agreementOn),
        text: quotes.find((quote) => quote.agreementOn)?.agreementOn === "HOTEL" ? "Their agreement" : quotes.some((quote) => quote.agreementOn) ? "Our agreement" : "Not known yet — on the quotation",
      },
    ];
    return {
      entryId: entry?.id ?? null,
      reach: {
        name: property.name,
        address: [property.address, property.city, property.country].filter(Boolean).join(", ") || null,
        city: property.city,
        phone: property.phone,
        website: property.website,
        email: property.generalEmail,
        contacts: property.contacts,
      },
      items: hotelContactItems.map((item) => {
        const found = items.find((one) => one.key === item.key)!;
        return { ...item, ok: found.ok, text: found.text || (found.ok ? "In" : "Not yet") };
      }),
    };
  }),

  /**
   * The hotel cannot help with the request (doc §4.11): the contact task is
   * closed with why — no availability, no groups, not interested — and the
   * property's Updates say so, for this request only; it stays on the event
   * and in every other search.
   */
  cantHelp: protectedProcedure
    .input(z.object({ id: z.string(), outcome: z.nativeEnum(ContactOutcome), note: z.string().max(2000) }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.$transaction(async (tx) => {
        const task = await tx.task.findUniqueOrThrow({
          where: { id: input.id },
          include: {
            type: { select: { name: true } },
            property: { select: { id: true, name: true } },
            event: { select: { name: true } },
            salesRequest: { select: { client: { select: { name: true } }, lines: { orderBy: { position: "asc" } } } },
          },
        });
        if ((task.type?.name !== HOTEL_CONTACT && task.type?.name !== GET_RATE) || !task.property) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Only a hotel contact or get rate task can be closed this way." });
        }
        const note = input.note.trim() || null;
        await tx.task.update({
          where: { id: task.id },
          data: { status: "DONE", doneAt: task.status === "DONE" ? task.doneAt : new Date(), outcome: input.outcome, outcomeNote: note },
        });
        const label = contactOutcomeLabels[input.outcome];
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "Task",
          entityId: task.id,
          summary: `Closed — the hotel cannot help: ${label}`,
          changes: note,
        });
        // On the property, for the record: who it could not help, with what.
        const asked = (task.salesRequest?.lines ?? []).map(
          (line) =>
            `${line.rooms} × ${line.roomType ?? "units"}${line.checkIn && line.checkOut ? `, ${formatRange(line.checkIn, line.checkOut)} (${nightsBetween(line.checkIn, line.checkOut)} nights)` : ""}`,
        );
        const what = [task.salesRequest ? `For ${task.salesRequest.client.name}` : null, task.event?.name].filter(Boolean).join(" · ");
        await tx.update.create({
          data: {
            kind: "CONTACT_OUTCOME",
            propertyId: task.property.id,
            authorId: ctx.session.user.id,
            happenedOn: today(),
            body: [`${label}${what ? ` — ${what}` : ""}`, ...asked, ...(note ? [note] : [])].join("\n"),
          },
        });
        await notify(tx, {
          to: [task.requestedById],
          actorId: ctx.session.user.id,
          kind: "TASK_STATUS",
          title: `${task.property.name} cannot help: ${label}`,
          body: note,
          link: `/tasks/${task.id}`,
          taskId: task.id,
        });
      });
      await deliverImmediate(ctx.db);
      return { ok: true };
    }),

  /**
   * Who at the hotel the request is emailed to, as they said on the call (doc
   * §4.11): kept on the task for its email, and among the hotel's contacts
   * when they are not there yet.
   */
  setEmailTo: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        name: z.string().trim().max(200),
        email: z.string().trim().max(300).email("That email address does not look right"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await ctx.db.$transaction(async (tx) => {
        const task = await tx.task.findUniqueOrThrow({ where: { id: input.id }, select: { id: true, propertyId: true } });
        await tx.task.update({ where: { id: task.id }, data: { emailToName: input.name || null, emailToAddress: input.email } });
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "Task",
          entityId: task.id,
          summary: "Who to email the request to",
          changes: [input.name, input.email].filter(Boolean).join(" · "),
        });
        if (task.propertyId) {
          const known = await tx.propertyContact.findFirst({ where: { propertyId: task.propertyId, email: { equals: input.email, mode: "insensitive" } } });
          if (known) {
            if (input.name && !known.name.trim()) await tx.propertyContact.update({ where: { id: known.id }, data: { name: input.name } });
          } else {
            await tx.propertyContact.create({ data: { propertyId: task.propertyId, name: input.name || input.email, email: input.email } });
            await logAudit(tx, { actorId: ctx.session.user.id, entity: "Property", entityId: task.propertyId, summary: `Contact added: ${input.name || input.email}` });
          }
        }
      });
      return { ok: true };
    }),

  /**
   * The request was emailed to the hotel (doc §4.11): a contact task not yet
   * started moves to In progress — and the property, on the event's board,
   * to Reached out, its status Quote requested (§3.9).
   */
  requestEmailed: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const task = await ctx.db.task.findUniqueOrThrow({ where: { id: input.id }, select: { id: true, status: true, propertyId: true, eventId: true } });
    if (task.status !== "BACKLOG" && task.status !== "TODO") return { moved: false };
    await ctx.db.$transaction(async (tx) => {
      await tx.task.update({ where: { id: task.id }, data: { status: "IN_PROGRESS", doneAt: null } });
      // On the event's list, a Prospect is now Reached out (doc §3.5).
      if (task.propertyId && task.eventId) {
        const entry = await tx.scoutingEntry.findUnique({ where: { eventId_propertyId: { eventId: task.eventId, propertyId: task.propertyId } }, select: { id: true, status: true } });
        if (entry?.status === "PROSPECT") {
          await tx.scoutingEntry.update({ where: { id: entry.id }, data: { status: "CONTACTED" } });
          await logAudit(tx, { actorId: ctx.session.user.id, entity: "ScoutingEntry", entityId: entry.id, summary: "Status: Prospect → Reached out (request emailed)" });
        }
      }
      await logAudit(tx, {
        actorId: ctx.session.user.id,
        entity: "Task",
        entityId: task.id,
        summary: "Request emailed to the hotel",
        changes: `Status: ${taskStatusLabels[task.status]} → ${taskStatusLabels.IN_PROGRESS}`,
      });
    });
    return { moved: true };
  }),

  /** The open hotel contact task for a property on an event, if any (doc §4.11) — for the event's map. */
  hotelContactFor: protectedProcedure.input(z.object({ propertyId: z.string(), eventId: z.string() })).query(({ ctx, input }) =>
    ctx.db.task.findFirst({
      where: { propertyId: input.propertyId, eventId: input.eventId, status: { not: "DONE" }, type: { name: HOTEL_CONTACT } },
      select: { id: true, status: true, assignees: { select: { id: true, name: true, email: true } } },
    }),
  ),

  /** A hotel contact task asked for by hand, from the event's map: to someone chosen, with a note. */
  createHotelContact: protectedProcedure
    .input(z.object({ propertyId: z.string(), eventId: z.string(), assigneeId: z.string().min(1, "Choose who contacts the property."), note: z.string().max(5000) }))
    .mutation(async ({ ctx, input }) => {
      const task = await ctx.db.$transaction((tx) =>
        ensureHotelContactTask(tx, {
          propertyId: input.propertyId,
          eventId: input.eventId,
          salesRequestId: null,
          actorId: ctx.session.user.id,
          assigneeIds: [input.assigneeId],
          note: input.note,
        }),
      );
      if (!task) throw new TRPCError({ code: "BAD_REQUEST", message: "There is already an open contact task for this property." });
      await deliverImmediate(ctx.db);
      return { id: task.id };
    }),

  byId: protectedProcedure.input(z.object({ id: z.string() })).query(({ ctx, input }) =>
    ctx.db.task.findFirst({ where: { id: input.id, ...visibleTo(ctx.session.user.id) }, include }),
  ),

  /** The task types the team has named so far. */
  types: protectedProcedure.query(({ ctx }) => ctx.db.taskType.findMany({ orderBy: { name: "asc" } })),

  /** Name a new task type — or find the one already called that. */
  addType: protectedProcedure
    .input(z.object({ name: z.string().trim().min(1, "Give the type a name").max(100) }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.taskType.findFirst({ where: { name: { equals: input.name, mode: "insensitive" } } });
      if (existing) return existing;
      const type = await ctx.db.taskType.create({ data: { name: input.name } });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "TaskType", entityId: type.id, summary: `Task type added: ${type.name}` });
      return type;
    }),

  create: protectedProcedure.input(taskInput).mutation(async ({ ctx, input }) => {
    const me = ctx.session.user.id;
    const own = input.private === true;
    // Added by Claude (the owner, 2026-12-07): marked so, with no requester —
    // whoever was talking to Claude is not told each time the task moves.
    const byClaude = !own && actingVia.getStore() !== undefined && input.requestedById === undefined;
    const created = await ctx.db.$transaction(async (tx) => {
      const status = input.status ?? "TODO";
      const task = await tx.task.create({
        data: {
          ...dataFrom(input),
          ...(await links(tx, input)),
          title: input.title,
          status,
          doneAt: status === "DONE" ? new Date() : null,
          // Whoever adds it asked for it, unless someone else is named.
          requestedById: own ? me : byClaude ? null : input.requestedById === undefined ? me : input.requestedById,
          addedByClaude: byClaude,
          addedFrom: byClaude ? (actingVia.getStore()?.from ?? null) : null,
          createdById: me,
          // Private: no type, and its maker completes it.
          ...(own && { private: true, typeId: null }),
          assignees: { connect: (own ? [me] : (input.assigneeIds ?? [])).map((id) => ({ id })) },
        },
        include,
      });
      await logAudit(tx, {
        actorId: ctx.session.user.id,
        entity: "Task",
        entityId: task.id,
        summary: `Task added: ${task.title}`,
        changes: task.assignees.length ? `To complete: ${readable(task).assignees}` : null,
      });
      // Doc §2.9: whoever is given it hears about it.
      await notify(tx, {
        to: task.assignees.map((person) => person.id),
        actorId: ctx.session.user.id,
        kind: "TASK_ASSIGNED",
        title: `${firstNameOf(ctx.session.user)} gave you a task: ${task.title}`,
        body: [task.deadline ? `Due ${formatDate(task.deadline)}` : null, task.details ? plainMentions(task.details) : null].filter(Boolean).join("\n") || null,
        link: `/tasks/${task.id}`,
        taskId: task.id,
      });
      // Someone @mentioned in the details is told (the owner, 2026-11-18) — unless they were just given it, or it is private.
      const mentioned = task.details && !task.private ? await mentionedIn(tx, task.details) : [];
      await notify(tx, {
        to: mentioned.filter((id) => !task.assignees.some((person) => person.id === id)),
        actorId: ctx.session.user.id,
        kind: "TASK_MENTION",
        title: `${firstNameOf(ctx.session.user)} mentioned you on "${task.title}"`,
        body: plainMentions(task.details ?? ""),
        link: `/tasks/${task.id}`,
        taskId: task.id,
      });
      return task;
    });
    await deliverImmediate(ctx.db);
    return created;
  }),

  /**
   * Put a Kanban column in a new order (doc §2.8): `ids` are the column's cards
   * as the person now sees them. Cards hidden by their filters keep their
   * place just after the card they followed, so nobody else's order jumps.
   */
  reorder: protectedProcedure
    .input(z.object({ status: z.enum(["BACKLOG", "TODO", "IN_PROGRESS"]), ids: z.array(z.string()).min(1).max(500), board: z.enum(["team", "private"]).optional() }))
    .mutation(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      await ctx.db.$transaction(async (tx) => {
        const column = await tx.task.findMany({
          where: {
            status: input.status,
            AND: [input.board === "team" ? { private: false } : input.board === "private" ? { private: true, createdById: me } : visibleTo(me)],
          },
          orderBy: boardOrderBy,
          select: { id: true },
        });
        const order = placeInColumn(
          column.map((task) => task.id),
          input.ids,
        );
        await Promise.all(order.map((id, index) => tx.task.update({ where: { id }, data: { boardOrder: index } })));
      });
      return { ok: true };
    }),

  /** Change a task: only the fields given. */
  update: protectedProcedure.input(taskInput.partial().extend({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const updated = await ctx.db.$transaction(async (tx) => {
      const { id, private: makePrivate, ...given } = input;
      const seen = await guard(tx, id, ctx.session.user.id);
      if (makePrivate === true && !seen.private) throw new TRPCError({ code: "BAD_REQUEST", message: "A team task cannot be made private — add a private task instead." });
      // A private task stays its maker's: nobody else is put on it, and it has no type.
      const fields = seen.private ? { ...given, assigneeIds: undefined, requestedById: undefined, typeId: undefined } : given;
      const before = await tx.task.findUniqueOrThrow({ where: { id }, include });
      const after = await tx.task.update({
        where: { id },
        data: {
          ...dataFrom(fields as z.infer<typeof taskInput>),
          ...(fields.salesRequestId ? await links(tx, fields as z.infer<typeof taskInput>) : {}),
          ...(fields.status !== undefined && {
            status: fields.status,
            doneAt: fields.status === "DONE" ? (before.status === "DONE" ? before.doneAt : new Date()) : null,
            // In a new column, it has no place there yet: it sits at the top.
            ...(fields.status !== before.status && { boardOrder: null }),
            // Reopened: the hotel's "cannot help" no longer stands (doc §4.11).
            ...(fields.status !== "DONE" && { outcome: null, outcomeNote: null }),
          }),
          ...(fields.assigneeIds !== undefined && { assignees: { set: fields.assigneeIds.map((assignee) => ({ id: assignee })) } }),
          // Moved to the team board: everyone can see it from now on.
          ...(makePrivate === false && seen.private && { private: false }),
        },
        include,
      });
      if (makePrivate === false && seen.private) await logAudit(tx, { actorId: ctx.session.user.id, entity: "Task", entityId: id, summary: "Moved from the private board to the team board" });
      const changes = diffFields(readable(before), readable(after), [...historyFields]);
      if (changes) {
        await logAudit(tx, { actorId: ctx.session.user.id, entity: "Task", entityId: id, summary: "Updated", changes });
      }
      // Doc §2.9: newly given it; and a move on, to whoever asked and whoever completes it.
      const had = new Set(before.assignees.map((person) => person.id));
      const added = after.assignees.filter((person) => !had.has(person.id)).map((person) => person.id);
      await notify(tx, {
        to: added,
        actorId: ctx.session.user.id,
        kind: "TASK_ASSIGNED",
        title: `${firstNameOf(ctx.session.user)} gave you a task: ${after.title}`,
        body: after.deadline ? `Due ${formatDate(after.deadline)}` : null,
        link: `/tasks/${id}`,
        taskId: id,
      });
      // Newly @mentioned in the details (the owner, 2026-11-18): told once, when first named there.
      if (fields.details !== undefined && after.details && !after.private) {
        const earlier = new Set(before.details ? await mentionedIn(tx, before.details) : []);
        const named = (await mentionedIn(tx, after.details)).filter((person) => !earlier.has(person) && !added.includes(person));
        await notify(tx, {
          to: named,
          actorId: ctx.session.user.id,
          kind: "TASK_MENTION",
          title: `${firstNameOf(ctx.session.user)} mentioned you on "${after.title}"`,
          body: plainMentions(after.details),
          link: `/tasks/${id}`,
          taskId: id,
        });
      }
      if (before.status !== after.status) {
        // A defect's task done: the defect is fixed, to be checked (doc §6.10).
        await settleDefectForTask(tx, id, after.status);
        await settleInspectionForTask(tx, id, after.status, ctx.session.user.id);
        await notify(tx, {
          to: [after.requestedBy?.id, ...after.assignees.map((person) => person.id)].filter((person) => !added.includes(person ?? "")),
          actorId: ctx.session.user.id,
          kind: "TASK_STATUS",
          title: `${firstNameOf(ctx.session.user)} moved "${after.title}" to ${taskStatusLabels[after.status]}`,
          link: `/tasks/${id}`,
          taskId: id,
        });
      }
      return after;
    });
    await deliverImmediate(ctx.db);
    return updated;
  }),

  remove: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    await guard(ctx.db, input.id, ctx.session.user.id);
    const files = await ctx.db.taskFile.findMany({ where: { taskId: input.id }, select: { pathname: true } });
    const removed = await ctx.db.task.delete({ where: { id: input.id } });
    // Its files go from the store too.
    await deleteStored(files.map((file) => file.pathname));
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Task", entityId: removed.id, summary: `Task removed: ${removed.title}` });
    return removed;
  }),

  // --- Files (doc §2.8, 2026-11-18) -----------------------------------------

  files: protectedProcedure.input(z.object({ taskId: z.string() })).query(async ({ ctx, input }) => {
    await guard(ctx.db, input.taskId, ctx.session.user.id);
    return ctx.db.taskFile.findMany({ where: { taskId: input.taskId }, orderBy: { createdAt: "desc" }, include: { uploadedBy: person } });
  }),

  /** Record a file the browser has just put in the store, under this task's own place — checked to be there. */
  addFile: protectedProcedure
    .input(z.object({ taskId: z.string(), pathname: z.string().max(1000), name: z.string().trim().min(1).max(300) }))
    .mutation(async ({ ctx, input }) => {
      await guard(ctx.db, input.taskId, ctx.session.user.id);
      if (!input.pathname.startsWith(taskFilePrefix(input.taskId))) throw new TRPCError({ code: "BAD_REQUEST", message: "That file is not this task's." });
      const stored = await storedFile(input.pathname);
      if (!stored) throw new TRPCError({ code: "BAD_REQUEST", message: "The file did not arrive — try uploading it again." });
      const file = await ctx.db.taskFile.create({
        data: { taskId: input.taskId, pathname: input.pathname, name: input.name, contentType: stored.contentType || null, size: stored.size, uploadedById: ctx.session.user.id },
        include: { uploadedBy: person },
      });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Task", entityId: input.taskId, summary: `File added: ${input.name}` });
      return file;
    }),

  /** Take a file off the task — it is deleted from the store as well. */
  removeFile: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const owned = await ctx.db.taskFile.findUniqueOrThrow({ where: { id: input.id }, select: { taskId: true } });
    await guard(ctx.db, owned.taskId, ctx.session.user.id);
    const file = await ctx.db.taskFile.delete({ where: { id: input.id } });
    await deleteStored([file.pathname]);
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Task", entityId: file.taskId, summary: `File removed: ${file.name}` });
  }),

  // --- Links (doc §2.5, the owner 2026-11-25) ---------------------------------

  /** A task's links — Google Sheets, Docs, any page — the newest first. */
  links: protectedProcedure.input(z.object({ taskId: z.string() })).query(async ({ ctx, input }) => {
    await guard(ctx.db, input.taskId, ctx.session.user.id);
    return ctx.db.taskLink.findMany({ where: { taskId: input.taskId }, orderBy: { createdAt: "desc" }, include: { addedBy: person } });
  }),

  addLink: protectedProcedure
    .input(
      z.object({
        taskId: z.string(),
        url: z
          .string()
          .trim()
          .max(2000)
          .transform((url) => (/^https?:\/\//i.test(url) ? url : `https://${url}`))
          .pipe(z.string().url("Paste the whole link — like https://docs.google.com/…")),
        title: z.string().trim().max(200).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await guard(ctx.db, input.taskId, ctx.session.user.id);
      const link = await ctx.db.taskLink.create({ data: { taskId: input.taskId, url: input.url, title: input.title || null, addedById: ctx.session.user.id }, include: { addedBy: person } });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Task", entityId: input.taskId, summary: `Link added: ${input.title || input.url}` });
      return link;
    }),

  removeLink: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const owned = await ctx.db.taskLink.findUniqueOrThrow({ where: { id: input.id }, select: { taskId: true } });
    await guard(ctx.db, owned.taskId, ctx.session.user.id);
    const link = await ctx.db.taskLink.delete({ where: { id: input.id } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Task", entityId: link.taskId, summary: `Link removed: ${link.title ?? link.url}` });
  }),

  // --- Comments --------------------------------------------------------------

  comments: protectedProcedure.input(z.object({ taskId: z.string() })).query(async ({ ctx, input }) => {
    await guard(ctx.db, input.taskId, ctx.session.user.id);
    return ctx.db.taskComment.findMany({
      where: { taskId: input.taskId },
      orderBy: { createdAt: "desc" },
      include: { author: person },
    });
  }),

  comment: protectedProcedure
    .input(z.object({ taskId: z.string(), body: z.string().trim().min(1, "A comment needs some text.").max(10_000) }))
    .mutation(async ({ ctx, input }) => {
      const comment = await ctx.db.$transaction(async (tx) => {
        const seen = await guard(tx, input.taskId, ctx.session.user.id);
        const created = await tx.taskComment.create({
          data: { taskId: input.taskId, body: input.body, authorId: ctx.session.user.id },
          include: { author: person },
        });
        const task = await tx.task.findUniqueOrThrow({
          where: { id: input.taskId },
          select: { title: true, requestedById: true, assignees: { select: { id: true } } },
        });
        // Doc §2.9: whoever is @mentioned, then everyone else on the task.
        const mentioned = seen.private ? [] : await mentionedIn(tx, input.body);
        const who = firstNameOf(ctx.session.user);
        const words = plainMentions(input.body);
        await notify(tx, {
          to: mentioned,
          actorId: ctx.session.user.id,
          kind: "TASK_MENTION",
          title: `${who} mentioned you on "${task.title}"`,
          body: words,
          link: `/tasks/${input.taskId}`,
          taskId: input.taskId,
        });
        await notify(tx, {
          to: [task.requestedById, ...task.assignees.map((assignee) => assignee.id)].filter((id) => !mentioned.includes(id ?? "")),
          actorId: ctx.session.user.id,
          kind: "TASK_COMMENT",
          title: `${who} commented on "${task.title}"`,
          body: words,
          link: `/tasks/${input.taskId}`,
          taskId: input.taskId,
        });
        await logAudit(tx, { actorId: ctx.session.user.id, entity: "Task", entityId: input.taskId, summary: `Commented: ${plainMentions(input.body).replace(/\s+/g, " ").slice(0, 160)}` });
        return created;
      });
      await deliverImmediate(ctx.db);
      return comment;
    }),

  /** Change your own comment's words; it then says it was edited. */
  editComment: protectedProcedure
    .input(z.object({ id: z.string(), body: z.string().trim().min(1, "A comment needs some text.").max(10_000) }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.taskComment.findUniqueOrThrow({ where: { id: input.id } });
      if (existing.authorId !== ctx.session.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only the person who wrote a comment can edit it." });
      }
      if (existing.body === input.body) return existing;
      const updated = await ctx.db.taskComment.update({ where: { id: input.id }, data: { body: input.body, editedAt: new Date() } });
      await logAudit(ctx.db, {
        actorId: ctx.session.user.id,
        entity: "Task",
        entityId: existing.taskId,
        summary: `Comment edited: ${plainMentions(input.body).replace(/\s+/g, " ").slice(0, 160)}`,
        changes: `Was: ${plainMentions(existing.body).replace(/\s+/g, " ").slice(0, 300)}`,
      });
      return updated;
    }),
});
