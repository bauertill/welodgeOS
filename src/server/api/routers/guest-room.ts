import { randomBytes } from "crypto";

import { TRPCError } from "@trpc/server";
import { z } from "zod";

import type { Prisma, PrismaClient } from "generated/prisma";

import { compareUnits, readChecklist } from "~/lib/inspections";
import { customFields, guestSelect } from "~/lib/guest-info";
import { guestFileUrl, pageWindow, reportState } from "~/lib/guest-room";
import { isVideo, photoSrc } from "~/lib/media";
import type { Guest } from "~/lib/rooming";
import { formatDate, formatRange } from "~/lib/format";
import { parseDay } from "~/lib/dates";
import { slotSelect, unitName, withHeadlines } from "~/server/api/routers/inspection";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "~/server/api/trpc";
import { logAudit } from "~/server/audit";
import { appUrl, brandedEmail, paragraphsHtml, sendEmail } from "~/server/email";
import { deliverImmediate, notify } from "~/server/notify";
import { STORED_FILE_PREFIX, storedFile } from "~/server/files";
import { storedLink } from "~/lib/file-link";
import { guestsOf } from "~/server/rooming";

/**
 * The guests' room page (doc §6.11, the owner 2026-11-29): one private link per stay on the rooming
 * list — emailed to the guests and printed as a QR card for the room. What is the room's own (codes,
 * Wi-Fi), what the property tells guests, emergency numbers, a way to report a problem, and the
 * check-in inspection report the guests have 24 hours to answer.
 */

type Db = PrismaClient | Prisma.TransactionClient;

const token = z.string().min(20).max(100);
const photo = z.object({ url: z.string().min(1).max(2000), name: z.string().max(300).nullish() });
const newToken = () => randomBytes(24).toString("base64url");

/** An email to guests: the lines as text, and as a simple page with the link as a button. */
function guestEmail(heading: string, lines: string[], link: string) {
  const text = [heading, "", ...lines].join("\n");
  // In the same frame as every We Lodge email (the owner, 2026-12-11); the link is the button.
  const body = paragraphsHtml(lines.filter((line) => line.trim() !== link && line.trim() !== "We Lodge").join("\n"));
  const html = brandedEmail({ heading, body, button: { text: "Open your room's page", link }, footer: "We Lodge &middot; Any problem during your stay? Tell us on your room's page." });
  return { text, html };
}
const names = (guests: unknown) =>
  ((guests as Guest[] | null) ?? [])
    .map((guest) => `${guest.firstName ?? ""} ${guest.lastName ?? ""}`.trim())
    .filter(Boolean);
const emails = (guests: unknown) => [...new Set(((guests as Guest[] | null) ?? []).map((guest) => guest.email?.trim().toLowerCase()).filter((email): email is string => Boolean(email && /.+@.+\..+/.test(email))))];

type Passport = { guest: string; url: string; name: string | null; at: string };
const passportsOf = (value: unknown) => ((value as Passport[] | null) ?? []).filter((one) => one && typeof one.url === "string");

/**
 * Email each stay's guests their link — every guest with an email on the rooming list. The check-in:
 * sent ahead or from the lobby, the room's details show from the morning of the arrival day.
 */
async function sendStayLinks(db: Db, stayIds: string[]) {
  const stays = await db.roomingStay.findMany({ where: { id: { in: stayIds }, removedAt: null }, include: { slot: { select: slotSelect }, salesRequest: { select: { event: { select: { timeZone: true } } } } } });
  let sent = 0;
  const nobody: string[] = [];
  for (const stay of stays) {
    const to = emails(stay.guests);
    if (!to.length) {
      nobody.push(unitName(stay.slot));
      continue;
    }
    const value = stay.guestToken ?? newToken();
    const link = `${appUrl()}/room/${value}`;
    const arrivesToday = pageWindow(stay, undefined, stay.salesRequest.event?.timeZone).state === "open";
    for (const address of to) {
      const ok = await sendEmail({
        to: address,
        subject: `Your check-in: ${stay.slot.category.property.name}, ${formatRange(stay.checkIn, stay.checkOut)} — We Lodge`,
        ...guestEmail(
          `Your check-in at ${stay.slot.category.property.name}`,
          [
            `Your room: ${unitName(stay.slot)}`,
            formatRange(stay.checkIn, stay.checkOut),
            "",
            "Your room's page has your check-in: how to get in, your codes, the Wi-Fi, who to call — and a button to tell us about any problem during your stay.",
            link,
            "",
            arrivesToday ? "First, please send a photo of your passport on the page." : `Your codes show there from the morning of ${formatDate(stay.checkIn)}. On arrival, please send a photo of your passport on the page.`,
            "",
            "Your check-in inspection report is there too: please tell us within 24 hours of arriving about anything that does not match.",
            "",
            "We Lodge",
          ],
          link,
        ),
      });
      if (ok) sent++;
    }
    await db.roomingStay.update({ where: { id: stay.id }, data: { guestToken: value, guestLinkSentAt: new Date() } });
  }
  return { sent, nobody, propertyId: stays[0]?.slot.category.property.id ?? null };
}

/** A stay from its link, with what its page needs — or not found. */
async function stayFor(db: Db, value: string) {
  const stay = await db.roomingStay.findUnique({
    where: { guestToken: value },
    include: { slot: { select: slotSelect }, salesRequest: { select: { eventId: true, event: { select: { id: true, name: true, guestContact: true, emergencyNumbers: true, timeZone: true } } } } },
  });
  if (!stay || stay.removedAt || !stay.salesRequest.event) throw new TRPCError({ code: "NOT_FOUND", message: "This page is not shared any more." });
  return { ...stay, event: stay.salesRequest.event };
}

/** Who is told when guests write: the event's team and the property's account manager. */
async function teamFor(db: Db, eventId: string, propertyId: string) {
  const [event, entry] = await Promise.all([
    db.event.findUnique({ where: { id: eventId }, select: { projectLeadId: true, accommodationManagers: { select: { id: true } } } }),
    db.scoutingEntry.findUnique({ where: { eventId_propertyId: { eventId, propertyId } }, select: { accountManagerId: true } }),
  ]);
  return [event?.projectLeadId, ...(event?.accommodationManagers.map((person) => person.id) ?? []), entry?.accountManagerId];
}

export const guestRoomRouter = createTRPCRouter({
  // --- The guests' page — no sign-in; the link's code is the only key ----------------------------

  page: publicProcedure.input(z.object({ token })).query(async ({ ctx, input }) => {
    const stay = await stayFor(ctx.db, input.token);
    const window = pageWindow(stay, undefined, stay.event.timeZone);
    const property = await ctx.db.property.findUniqueOrThrow({
      where: { id: stay.slot.category.property.id },
      select: { id: true, name: true, type: true, address: true, city: true, country: true, latitude: true, longitude: true, website: true, ...guestSelect, guestCustom: true, photos: { orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { url: true }, take: 6 } },
    });
    const { photos, guestCustom, ...propertyInfo } = property;
    const base = {
      token: input.token,
      uploadPrefix: `uploads/guests/${stay.id}/`,
      window,
      event: { name: stay.event.name, guestContact: stay.event.guestContact, emergencyNumbers: stay.event.emergencyNumbers },
      property: { ...propertyInfo, custom: customFields(guestCustom).filter((field) => field.value), photo: (() => { const first = photos.map((one) => one.url).find((url) => !isVideo(url)); return first ? photoSrc(first) : null; })() },
      room: { unit: unitName(stay.slot).split(" · ").slice(1).join(" · "), roomType: stay.slot.category.name },
      stay: { checkIn: stay.checkIn, checkOut: stay.checkOut, dates: formatRange(stay.checkIn, stay.checkOut), guests: names(stay.guests), guestEmail: stay.guestEmail },
    };
    if (window.state !== "open") return { ...base, roomInfo: null, issues: [], report: null, passports: [] };

    // The check-in report's 24 hours start the first time the guests open their page on their arrival
    // day — or when our person on site checks them in, if that is first.
    if (!stay.reportOpenedAt && reportState(stay, undefined, stay.event.timeZone).state === "waiting") {
      stay.reportOpenedAt = new Date();
      await ctx.db.roomingStay.update({ where: { id: stay.id }, data: { reportOpenedAt: stay.reportOpenedAt } });
    }
    const sent = passportsOf(stay.passports);
    const people = names(stay.guests);
    const passports = (people.length ? people : ["Guest 1"]).map((guest) => ({ guest, received: sent.some((one) => one.guest === guest) }));

    const [info, inspection, issues, defects] = await Promise.all([
      ctx.db.guestRoomInfo.findUnique({ where: { eventId_slotId: { eventId: stay.event.id, slotId: stay.slotId } } }),
      ctx.db.inspection.findFirst({
        where: { eventId: stay.event.id, slotId: stay.slotId, status: "DONE" },
        orderBy: { finishedAt: "desc" },
        include: { results: true, photos: { orderBy: { createdAt: "asc" } }, inspector: { select: { name: true } } },
      }),
      ctx.db.defect.findMany({ where: { stayId: stay.id }, orderBy: { createdAt: "desc" } }),
      ctx.db.defect.findMany({ where: { eventId: stay.event.id, slotId: stay.slotId, source: "TEAM", status: { not: "CHECKED" } }, orderBy: { createdAt: "asc" } }),
    ]);
    const known = await withHeadlines(ctx.db, defects);
    const files = (list: unknown) => ((list as { url: string; name?: string | null }[] | null) ?? []).map((one) => ({ url: guestFileUrl(input.token, one.url) }));
    const checklist = inspection ? readChecklist(inspection.checklist) : [];
    const answer = new Map((inspection?.results ?? []).map((result) => [result.itemId, result]));
    const status = reportState(stay, undefined, stay.event.timeZone);
    return {
      ...base,
      passports,
      roomInfo: info && { entranceCode: info.entranceCode, roomCode: info.roomCode, wifiName: info.wifiName, wifiPassword: info.wifiPassword, notes: info.notes },
      issues: issues.map((issue) => ({ id: issue.id, kind: issue.source, description: issue.description, area: issue.area, status: issue.status, createdAt: issue.createdAt, photos: files(issue.photos) })),
      report: inspection
        ? {
            ...status,
            inspectedOn: inspection.finishedAt,
            inspector: inspection.inspector?.name?.split(" ")[0] ?? null,
            body:
              status.state === "before-arrival" || status.state === "waiting"
                ? null
                : {
                    sections: checklist.map((section) => ({
                      area: section.area,
                      kind: section.kind,
                      items: section.items.map((item) => {
                        const result = answer.get(item.id);
                        return { label: item.label, expected: item.expected, ok: result?.ok ?? null, count: result?.count ?? null, notApplicable: result?.notApplicable ?? false, note: result?.note ?? null };
                      }),
                    })),
                    known: known.map((defect) => ({ id: defect.id, headline: defect.headline, area: defect.area, photos: files(defect.photos) })),
                    photos: inspection.photos.map((one) => ({ url: guestFileUrl(input.token, one.url) })),
                  },
          }
        : null,
    };
  }),

  /**
   * The guests give their email: the check-in report opens — from the arrival day — and its 24 hours
   * start; a copy of the link goes to that email.
   */
  giveEmail: publicProcedure.input(z.object({ token, email: z.string().trim().toLowerCase().email("That email does not look right.").max(200) })).mutation(async ({ ctx, input }) => {
    const stay = await stayFor(ctx.db, input.token);
    if (pageWindow(stay, undefined, stay.event.timeZone).state !== "open") throw new TRPCError({ code: "BAD_REQUEST", message: "This page is not open right now." });
    const status = reportState(stay, undefined, stay.event.timeZone);
    const opens = status.state === "waiting";
    await ctx.db.roomingStay.update({ where: { id: stay.id }, data: { guestEmail: input.email, ...(opens && { reportOpenedAt: new Date() }) } });
    const link = `${appUrl()}/room/${input.token}`;
    const room = unitName(stay.slot);
    await sendEmail({
      to: input.email,
      subject: `Your room at ${stay.slot.category.property.name} — We Lodge`,
      ...guestEmail(`Welcome to ${room}`, [
        "Everything about your room — codes, Wi-Fi, who to call, and a way to tell us about any problem — is on your page:",
        link,
        "",
        opens ? "Please go through your check-in inspection report there. If anything does not match what you find, tell us on the page within 24 hours; after that, the report stands as the condition of the room when you arrived." : "",
        "",
        "We Lodge",
      ], link),
    });
    await logAudit(ctx.db, { actorId: null, entity: "Property", entityId: stay.slot.category.property.id, summary: `Guests of ${room} gave their email on their room page${opens ? " — their check-in report's 24 hours started" : ""}` });
    return { opened: opens };
  }),

  /** The guests say the check-in report matches what they found. */
  confirmReport: publicProcedure.input(z.object({ token })).mutation(async ({ ctx, input }) => {
    const stay = await stayFor(ctx.db, input.token);
    if (reportState(stay, undefined, stay.event.timeZone).state !== "open") throw new TRPCError({ code: "BAD_REQUEST", message: "The 24 hours for this report are over." });
    await ctx.db.roomingStay.update({ where: { id: stay.id }, data: { reportConfirmedAt: new Date() } });
    await logAudit(ctx.db, { actorId: null, entity: "Property", entityId: stay.slot.category.property.id, summary: `Guests of ${unitName(stay.slot)} confirmed their check-in inspection report` });
  }),

  /**
   * A problem from the guests — something broken or not right during the stay, or something that
   * does not match the check-in report (only within its 24 hours). It lands in the event's defects,
   * marked as from the guests, and the team is told at once.
   */
  report: publicProcedure
    .input(
      z.object({
        token,
        kind: z.enum(["GUEST", "GUEST_CHECK_IN"]),
        area: z.string().trim().max(100).optional(),
        description: z.string().trim().min(3, "Tell us what is wrong.").max(2000),
        urgent: z.boolean().default(false),
        name: z.string().trim().max(200).optional(),
        photos: z.array(photo).max(10).default([]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const stay = await stayFor(ctx.db, input.token);
      if (pageWindow(stay, undefined, stay.event.timeZone).state !== "open") throw new TRPCError({ code: "BAD_REQUEST", message: "This page is not open right now — please contact We Lodge directly." });
      if (input.kind === "GUEST_CHECK_IN" && reportState(stay, undefined, stay.event.timeZone).state !== "open") throw new TRPCError({ code: "BAD_REQUEST", message: "The 24 hours to answer the check-in report are over — report it as a problem instead." });
      // Only files the guests uploaded through this page.
      const photos = input.photos.filter((one) => one.url.startsWith(`/api/room/${input.token}/file/`)).map((one) => ({ url: one.url.replace(`/api/room/${input.token}/file/`, "/api/files/stored/"), name: one.name ?? null }));
      const room = unitName(stay.slot);
      const defect = await ctx.db.defect.create({
        data: {
          eventId: stay.event.id,
          slotId: stay.slotId,
          stayId: stay.id,
          source: input.kind,
          area: input.area || null,
          description: input.description,
          // The office judges what the guests send — an urgent one stops the room until it is checked.
          severity: input.urgent ? "BEFORE_CHECK_IN" : "NOT_SURE",
          photos,
          reporterName: input.name || names(stay.guests)[0] || null,
        },
      });
      // And into the call log, with the calls and messages about the stay (the owner, 2026-12-11).
      const request = await ctx.db.roomingStay.findUnique({ where: { id: stay.id }, select: { salesRequest: { select: { clientId: true } } } });
      await ctx.db.opsCase.create({
        data: {
          kind: "ISSUE",
          eventId: stay.event.id,
          propertyId: stay.slot.category.property.id,
          slotId: stay.slotId,
          stayId: stay.id,
          clientId: request?.salesRequest.clientId ?? null,
          reportedBy: defect.reporterName,
          channel: "GUEST_PAGE",
          title: `${input.kind === "GUEST_CHECK_IN" ? "Not as in the check-in report: " : ""}${input.area ? `${input.area}: ` : ""}${input.description}`.slice(0, 300),
          details: input.description,
          urgency: input.urgent ? "URGENT" : "NORMAL",
          defectId: defect.id,
        },
      });
      await notify(ctx.db, {
        to: await teamFor(ctx.db, stay.event.id, stay.slot.category.property.id),
        actorId: null,
        kind: "GUEST_ISSUE",
        title: `${input.urgent ? "URGENT — " : ""}${input.kind === "GUEST_CHECK_IN" ? "Not as in the check-in report" : "Guests report a problem"}: ${room}`,
        body: `${input.area ? `${input.area}: ` : ""}${input.description}${defect.reporterName ? ` — ${defect.reporterName}` : ""}`,
        link: `/events/${stay.event.id}/operations/defects`,
      });
      await deliverImmediate(ctx.db as PrismaClient);
      await logAudit(ctx.db, { actorId: null, entity: "Property", entityId: stay.slot.category.property.id, summary: `Guests of ${room} reported: ${input.description.slice(0, 120)}` });
      return { id: defect.id };
    }),

  /** A photo the guests uploaded for a problem — recorded, and opened again only through their link. */
  recordPhoto: publicProcedure.input(z.object({ token, pathname: z.string().max(1000), name: z.string().trim().min(1).max(300) })).mutation(async ({ ctx, input }) => {
    const stay = await stayFor(ctx.db, input.token);
    if (!input.pathname.startsWith(`${STORED_FILE_PREFIX}guests/${stay.id}/`)) throw new TRPCError({ code: "BAD_REQUEST", message: "That file is not an upload." });
    const stored = await storedFile(input.pathname);
    if (!stored) throw new TRPCError({ code: "BAD_REQUEST", message: "The photo did not arrive — try again." });
    const file = await ctx.db.storedFile.upsert({ where: { pathname: input.pathname }, update: {}, create: { pathname: input.pathname, name: input.name, contentType: stored.contentType || null, size: stored.size } });
    return { url: guestFileUrl(input.token, storedLink(file.id, file.name)), name: file.name };
  }),

  /**
   * A photo of a guest's passport, from the top of their page (the owner 2026-11-29: "they just need to
   * send a picture of their passport"). Kept privately for the team; the page only says it arrived.
   */
  uploadPassport: publicProcedure.input(z.object({ token, guest: z.string().trim().min(1).max(200), pathname: z.string().max(1000), name: z.string().trim().min(1).max(300) })).mutation(async ({ ctx, input }) => {
    const stay = await stayFor(ctx.db, input.token);
    if (pageWindow(stay, undefined, stay.event.timeZone).state !== "open") throw new TRPCError({ code: "BAD_REQUEST", message: "This page is not open right now." });
    if (!input.pathname.startsWith(`${STORED_FILE_PREFIX}guests/${stay.id}/`)) throw new TRPCError({ code: "BAD_REQUEST", message: "That file is not an upload." });
    const stored = await storedFile(input.pathname);
    if (!stored) throw new TRPCError({ code: "BAD_REQUEST", message: "The photo did not arrive — try again." });
    const file = await ctx.db.storedFile.upsert({ where: { pathname: input.pathname }, update: {}, create: { pathname: input.pathname, name: input.name, contentType: stored.contentType || null, size: stored.size } });
    const list = passportsOf(stay.passports).filter((one) => one.guest !== input.guest);
    list.push({ guest: input.guest, url: storedLink(file.id, file.name), name: file.name, at: new Date().toISOString() });
    await ctx.db.roomingStay.update({ where: { id: stay.id }, data: { passports: list } });
    await logAudit(ctx.db, { actorId: null, entity: "Property", entityId: stay.slot.category.property.id, summary: `Passport photo received: ${input.guest}, ${unitName(stay.slot)}` });
  }),

  // --- The team's side ------------------------------------------------------------------------------

  /** Every stay at the event's rooms with its guests' page: by property and room — the Guests view. */
  guests: protectedProcedure.input(z.object({ eventId: z.string() })).query(async ({ ctx, input }) => {
    const event = await ctx.db.event.findUniqueOrThrow({ where: { id: input.eventId }, select: { guestContact: true, emergencyNumbers: true, timeZone: true } });
    const stays = await ctx.db.roomingStay.findMany({
      where: { removedAt: null, salesRequest: { eventId: input.eventId } },
      orderBy: { checkIn: "asc" },
      include: { slot: { select: slotSelect }, salesRequest: { select: { client: { select: { name: true, shortName: true } } } }, _count: { select: { defects: true } } },
    });
    const infos = await ctx.db.guestRoomInfo.findMany({ where: { eventId: input.eventId, slotId: { in: stays.map((stay) => stay.slotId) } } });
    const rooms = new Map<string, { slotId: string; unit: string; roomType: string; slotNumber: number; unitNumber: string | null; propertyId: string; property: string; info: (typeof infos)[number] | null; stays: unknown[] }>();
    const out = stays.map((stay) => ({
      id: stay.id,
      slotId: stay.slotId,
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      guests: names(stay.guests),
      emails: emails(stay.guests),
      client: stay.salesRequest.client.shortName ?? stay.salesRequest.client.name,
      token: stay.guestToken,
      sentAt: stay.guestLinkSentAt,
      guestEmail: stay.guestEmail,
      window: pageWindow(stay, undefined, event.timeZone),
      report: reportState(stay, undefined, event.timeZone),
      reported: stay._count.defects,
      passports: passportsOf(stay.passports).length,
      checkedInAt: stay.checkedInAt,
    }));
    for (const stay of stays) {
      if (!rooms.has(stay.slotId))
        rooms.set(stay.slotId, {
          slotId: stay.slotId,
          unit: unitName(stay.slot).split(" · ").slice(1).join(" · "),
          roomType: stay.slot.category.name,
          slotNumber: stay.slot.slotNumber,
          unitNumber: stay.slot.unitNumber,
          propertyId: stay.slot.category.property.id,
          property: stay.slot.category.property.name,
          info: infos.find((info) => info.slotId === stay.slotId) ?? null,
          stays: [],
        });
    }
    const list = [...rooms.values()].sort((a, b) => a.property.localeCompare(b.property) || compareUnits(a, b)).map((room) => ({ ...room, stays: out.filter((stay) => stay.slotId === room.slotId) }));
    return { event, rooms: list };
  }),

  /** A room's own details for its guests — codes, Wi-Fi, anything else — at this event. */
  saveRoomInfo: protectedProcedure
    .input(
      z.object({
        eventId: z.string(),
        slotId: z.string(),
        entranceCode: z.string().trim().max(200),
        roomCode: z.string().trim().max(200),
        wifiName: z.string().trim().max(200),
        wifiPassword: z.string().trim().max(200),
        notes: z.string().trim().max(4000),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { eventId, slotId, ...fields } = input;
      const data = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value || null])) as Record<keyof typeof fields, string | null>;
      await ctx.db.guestRoomInfo.upsert({ where: { eventId_slotId: { eventId, slotId } }, update: { ...data, updatedById: ctx.session.user.id }, create: { eventId, slotId, ...data, updatedById: ctx.session.user.id } });
      const slot = await ctx.db.roomSlot.findUniqueOrThrow({ where: { id: slotId }, select: slotSelect });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: slot.category.property.id, summary: `Room details for guests changed: ${unitName(slot)}` });
    }),

  /** The event's emergency numbers and our contact for guests — on every guest page. */
  saveEventGuestInfo: protectedProcedure
    .input(z.object({ eventId: z.string(), emergencyNumbers: z.string().trim().max(1000), guestContact: z.string().trim().max(1000), timeZone: z.string().trim().max(100).optional() }))
    .mutation(async ({ ctx, input }) => {
    if (input.timeZone) {
      try {
        new Intl.DateTimeFormat("en", { timeZone: input.timeZone });
      } catch {
        throw new TRPCError({ code: "BAD_REQUEST", message: `${input.timeZone} is not a time zone — pick one from the list.` });
      }
    }
    await ctx.db.event.update({ where: { id: input.eventId }, data: { emergencyNumbers: input.emergencyNumbers || null, guestContact: input.guestContact || null, ...(input.timeZone !== undefined && { timeZone: input.timeZone || null }) } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Event", entityId: input.eventId, summary: "Emergency numbers and contact for guests changed" });
  }),

  /** Make the links of these stays (those without one); with `fresh`, a new link — the old one stops working. */
  makeLinks: protectedProcedure.input(z.object({ stayIds: z.array(z.string()).min(1).max(500), fresh: z.boolean().default(false) })).mutation(async ({ ctx, input }) => {
    const stays = await ctx.db.roomingStay.findMany({ where: { id: { in: input.stayIds } }, select: { id: true, guestToken: true, slot: { select: slotSelect } } });
    const made = stays.filter((stay) => input.fresh || !stay.guestToken);
    for (const stay of made) await ctx.db.roomingStay.update({ where: { id: stay.id }, data: { guestToken: newToken() } });
    // One line per property (doc §2.15): new room links, or fresh ones that stop the old.
    const byProperty = new Map<string, string[]>();
    for (const stay of made) byProperty.set(stay.slot.category.property.id, [...(byProperty.get(stay.slot.category.property.id) ?? []), unitName(stay.slot)]);
    for (const [propertyId, rooms] of byProperty)
      await logAudit(ctx.db, {
        actorId: ctx.session.user.id,
        entity: "Property",
        entityId: propertyId,
        summary: `${input.fresh ? "Fresh guest room links made — the old ones stop working" : "Guest room links made"}: ${rooms.length} room${rooms.length === 1 ? "" : "s"}`,
        changes: rooms.join("\n"),
      });
  }),

  /**
   * Email each stay's guests their link — every guest with an email on the rooming list. Says how many
   * went, and which stays have nobody to send to.
   */
  sendLinks: protectedProcedure.input(z.object({ stayIds: z.array(z.string()).min(1).max(500) })).mutation(async ({ ctx, input }) => {
    const result = await sendStayLinks(ctx.db, input.stayIds);
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: result.propertyId ?? "", summary: `Room links emailed to guests: ${result.sent} email${result.sent === 1 ? "" : "s"}` });
    return { sent: result.sent, nobody: result.nobody };
  }),

  // --- Check-in on site (the owner 2026-11-29: "how that would look like actually at the apartment with my phone") ---

  /** The stays arriving on a day, by property and room: guests and their emails, link, passports, key, checked in. */
  checkIns: protectedProcedure.input(z.object({ eventId: z.string(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })).query(async ({ ctx, input }) => {
    const stays = await ctx.db.roomingStay.findMany({
      where: { removedAt: null, salesRequest: { eventId: input.eventId }, checkIn: parseDay(input.day) },
      include: { slot: { select: slotSelect }, salesRequest: { select: { client: { select: { name: true, shortName: true } } } } },
    });
    return stays
      .map((stay) => ({
        id: stay.id,
        propertyId: stay.slot.category.property.id,
        property: stay.slot.category.property.name,
        unit: unitName(stay.slot).split(" · ").slice(1).join(" · "),
        slotNumber: stay.slot.slotNumber,
        unitNumber: stay.slot.unitNumber,
        roomType: stay.slot.category.name,
        client: stay.salesRequest.client.shortName ?? stay.salesRequest.client.name,
        checkOut: stay.checkOut,
        arrival: [...new Set(guestsOf(stay.guests).map((guest) => [guest.flight, guest.lands].filter(Boolean).join(" ")).filter(Boolean))].join(", ") || null,
        guests: ((stay.guests as Guest[] | null) ?? []).map((guest, index) => ({ index, name: `${guest.firstName ?? ""} ${guest.lastName ?? ""}`.trim() || `Guest ${index + 1}`, email: guest.email?.trim() ?? "" })),
        token: stay.guestToken,
        sentAt: stay.guestLinkSentAt,
        passports: passportsOf(stay.passports).map((one) => ({ guest: one.guest, url: one.url, at: one.at })),
        keyHandedOver: stay.keyHandedOver,
        checkedInAt: stay.checkedInAt,
      }))
      .sort((a, b) => a.property.localeCompare(b.property) || compareUnits(a, b));
  }),

  /** Guests' emails, asked for in the lobby — kept on the rooming list. */
  saveGuestEmails: protectedProcedure
    .input(z.object({ stayId: z.string(), emails: z.array(z.object({ index: z.number().int().min(0).max(50), email: z.string().trim().toLowerCase().max(200) })).max(50) }))
    .mutation(async ({ ctx, input }) => {
      for (const one of input.emails) if (one.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(one.email)) throw new TRPCError({ code: "BAD_REQUEST", message: `${one.email} does not look like an email.` });
      const stay = await ctx.db.roomingStay.findUniqueOrThrow({ where: { id: input.stayId }, include: { slot: { select: slotSelect } } });
      const guests = [...((stay.guests as Guest[] | null) ?? [])];
      for (const one of input.emails) {
        while (guests.length <= one.index) guests.push({ firstName: "", lastName: "" });
        guests[one.index] = { ...guests[one.index]!, email: one.email || undefined };
      }
      await ctx.db.roomingStay.update({ where: { id: stay.id }, data: { guests, changedById: ctx.session.user.id } });
      await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: stay.slot.category.property.id, summary: `Guests' emails taken at check-in: ${unitName(stay.slot)}` });
    }),

  /** Send a stay's guests their check-in — the link to their room's page — now. */
  sendCheckIn: protectedProcedure.input(z.object({ stayId: z.string() })).mutation(async ({ ctx, input }) => {
    const result = await sendStayLinks(ctx.db, [input.stayId]);
    if (!result.sent) throw new TRPCError({ code: "BAD_REQUEST", message: result.nobody.length ? "No guest email yet — add one first." : "The email could not be sent — try again." });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: result.propertyId ?? "", summary: `Check-in sent to the guests: ${result.sent} email${result.sent === 1 ? "" : "s"}` });
    return { sent: result.sent };
  }),

  /** A physical key handed over, or not. */
  setKey: protectedProcedure.input(z.object({ stayId: z.string(), on: z.boolean() })).mutation(async ({ ctx, input }) => {
    const stay = await ctx.db.roomingStay.update({ where: { id: input.stayId }, data: { keyHandedOver: input.on }, select: { slot: { select: slotSelect } } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: stay.slot.category.property.id, summary: `${input.on ? "Key handed over" : "Key hand-over undone"}: ${unitName(stay.slot)}` });
  }),

  /** Checked in: the guests are in — and their check-in report's 24 hours start, if they had not yet. */
  setCheckedIn: protectedProcedure.input(z.object({ stayId: z.string(), on: z.boolean() })).mutation(async ({ ctx, input }) => {
    const stay = await ctx.db.roomingStay.findUniqueOrThrow({ where: { id: input.stayId }, include: { slot: { select: slotSelect } } });
    await ctx.db.roomingStay.update({
      where: { id: stay.id },
      data: input.on ? { checkedInAt: new Date(), checkedInById: ctx.session.user.id, ...(!stay.reportOpenedAt && { reportOpenedAt: new Date() }) } : { checkedInAt: null, checkedInById: null },
    });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "Property", entityId: stay.slot.category.property.id, summary: `${input.on ? "Checked in" : "Check-in undone"}: ${unitName(stay.slot)}` });
  }),
});
