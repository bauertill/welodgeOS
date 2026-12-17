import { type Prisma } from "generated/prisma";
import { z } from "zod";

import { dayKey } from "~/lib/dates";
import { adminProcedure, createTRPCRouter } from "~/server/api/trpc";
import { splitVia } from "~/server/audit";
import { db as dbClient } from "~/server/db";

type Db = typeof dbClient;

/**
 * Activity (doc §2.15, the owner 2026-12-08: "a way to see who does what, for management"): every
 * change anyone made in OS, as the history already records it — the general audit trail and the
 * room-night ledger — by person, by area and by day. For admins only: today the owner and the
 * two managers.
 */

/** Which part of OS a history line is about, as management reads it. */
export const AREAS = ["Properties", "Sales", "Rooms", "Tasks", "Events", "Team", "Other"] as const;
export type Area = (typeof AREAS)[number];

const AREA_OF: Record<string, Area> = {
  Property: "Properties",
  ScoutingEntry: "Properties",
  CategoryContract: "Properties",
  Provider: "Properties",
  SiteVisit: "Properties",
  SalesRequest: "Sales",
  Client: "Sales",
  RateCard: "Sales",
  Contract: "Sales",
  AgreementTemplate: "Sales",
  Task: "Tasks",
  TaskType: "Tasks",
  Event: "Events",
  StaggerScenario: "Events",
  Contractor: "Events",
  Partner: "Events",
  Artifact: "Events",
  ChecklistTemplate: "Events",
  User: "Team",
  ApprovedSignIn: "Team",
  TeamTag: "Team",
  Update: "Team",
};
const areaOf = (entity: string): Area => AREA_OF[entity] ?? "Other";
const entitiesOf = (area: Area) => Object.entries(AREA_OF).filter(([, a]) => a === area).map(([entity]) => entity);

const VIA_CLAUDE = "via Claude";

/** Tasks someone keeps to themselves (doc §2.8): their history is theirs alone, here too. */
async function othersPrivateTasks(db: Db, viewerId: string) {
  const rows = await db.task.findMany({ where: { private: true, NOT: { createdById: viewerId } }, select: { id: true } });
  return rows.map((row) => row.id);
}

const rangeInput = z.object({
  /** YYYY-MM-DD, inclusive. */
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
const bounds = ({ from, to }: { from: string; to: string }) => ({
  gte: new Date(`${from}T00:00:00Z`),
  lt: new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000),
});

type Thing = { name: string; href: string | null };

/** What each history line is about, named and linked — "Updated" alone says nothing. */
async function thingsOf(db: Db, rows: { entity: string; entityId: string }[]) {
  const ids = (entity: string) => [...new Set(rows.filter((row) => row.entity === entity).map((row) => row.entityId))];
  const things = new Map<string, Thing>();
  const put = (entity: string, id: string, name: string, href: string | null) => things.set(`${entity}:${id}`, { name, href });
  const [properties, scouting, requests, clients, tasks, events, contractors, providers, contracts, visits, artifacts, scenarios, users] = await Promise.all([
    db.property.findMany({ where: { id: { in: ids("Property") } }, select: { id: true, name: true } }),
    db.scoutingEntry.findMany({ where: { id: { in: ids("ScoutingEntry") } }, select: { id: true, property: { select: { id: true, name: true } }, event: { select: { name: true } } } }),
    db.salesRequest.findMany({ where: { id: { in: ids("SalesRequest") } }, select: { id: true, tradeName: true, client: { select: { name: true } }, event: { select: { name: true } } } }),
    db.client.findMany({ where: { id: { in: ids("Client") } }, select: { id: true, name: true } }),
    db.task.findMany({ where: { id: { in: ids("Task") } }, select: { id: true, title: true } }),
    db.event.findMany({ where: { id: { in: ids("Event") } }, select: { id: true, name: true } }),
    db.contractor.findMany({ where: { id: { in: ids("Contractor") } }, select: { id: true, name: true } }),
    db.provider.findMany({ where: { id: { in: ids("Provider") } }, select: { id: true, name: true } }),
    db.contract.findMany({ where: { id: { in: ids("Contract") } }, select: { id: true, name: true, salesRequestId: true, propertyId: true } }),
    db.siteVisit.findMany({ where: { id: { in: ids("SiteVisit") } }, select: { id: true, title: true } }),
    db.artifact.findMany({ where: { id: { in: ids("Artifact") } }, select: { id: true, title: true } }),
    db.staggerScenario.findMany({ where: { id: { in: ids("StaggerScenario") } }, select: { id: true, name: true } }),
    db.user.findMany({ where: { id: { in: ids("User") } }, select: { id: true, name: true, email: true } }),
  ]);
  for (const p of properties) put("Property", p.id, p.name, `/properties/${p.id}`);
  for (const s of scouting) put("ScoutingEntry", s.id, `${s.property.name}${s.event ? ` (${s.event.name})` : ""}`, `/properties/${s.property.id}`);
  for (const r of requests) put("SalesRequest", r.id, `${r.tradeName?.trim() || r.client.name}${r.event ? ` — ${r.event.name}` : ""}`, `/sales/${r.id}`);
  for (const c of clients) put("Client", c.id, c.name, `/clients/${c.id}`);
  for (const t of tasks) put("Task", t.id, t.title, `/tasks/${t.id}`);
  for (const e of events) put("Event", e.id, e.name, `/events/${e.id}`);
  for (const c of contractors) put("Contractor", c.id, c.name, `/contractors/${c.id}`);
  for (const p of providers) put("Provider", p.id, p.name, `/providers/${p.id}`);
  for (const c of contracts)
    put("Contract", c.id, c.name, c.salesRequestId ? `/sales/${c.salesRequestId}` : c.propertyId ? `/properties/${c.propertyId}` : null);
  for (const v of visits) put("SiteVisit", v.id, v.title, `/site-visits/${v.id}`);
  for (const a of artifacts) put("Artifact", a.id, a.title, `/artifacts/${a.id}`);
  for (const s of scenarios) put("StaggerScenario", s.id, s.name, `/stagger/${s.id}`);
  const partners = await db.partner.findMany({ where: { id: { in: ids("Partner") } }, select: { id: true, name: true } });
  for (const p of partners) put("Partner", p.id, p.name, `/partners/${p.id}`);
  for (const u of users) put("User", u.id, u.name ?? u.email ?? "a team member", null);
  for (const id of ids("Update")) put("Update", id, "Team updates", "/updates");
  for (const id of ids("AgreementTemplate")) put("AgreementTemplate", id, id === "framework" ? "Framework agreement (clients)" : "Agreement for US hotels", id === "framework" ? "/agreement-template" : "/agreement-template?kind=hotel-us");
  return things;
}

export const activityRouter = createTRPCRouter({
  /**
   * Per person over the days asked: how many changes, in which areas, rooms moved, how many
   * through Claude, on how many days, and when they last did anything at all.
   */
  summary: adminProcedure.input(rangeInput).query(async ({ ctx, input }) => {
    const createdAt = bounds(input);
    const hidden = await othersPrivateTasks(ctx.db, ctx.session.user.id);
    const notHidden: Prisma.AuditEntryWhereInput = hidden.length ? { NOT: { entity: "Task", entityId: { in: hidden } } } : {};
    const [people, audit, ledger, lastAudit, lastLedger] = await Promise.all([
      ctx.db.user.findMany({ where: { removedAt: null }, select: { id: true, name: true, email: true, image: true }, orderBy: { name: "asc" } }),
      ctx.db.auditEntry.findMany({ where: { createdAt, actorId: { not: null }, ...notHidden }, select: { actorId: true, entity: true, createdAt: true, summary: true } }),
      ctx.db.ledgerEntry.findMany({ where: { createdAt, actorId: { not: null } }, select: { actorId: true, createdAt: true, nightCount: true, summary: true } }),
      ctx.db.auditEntry.groupBy({ by: ["actorId"], where: { actorId: { not: null } }, _max: { createdAt: true } }),
      ctx.db.ledgerEntry.groupBy({ by: ["actorId"], where: { actorId: { not: null } }, _max: { createdAt: true } }),
    ]);

    type Row = { changes: number; areas: Partial<Record<Area, number>>; roomNights: number; viaClaude: number; days: Map<string, number> };
    const rows = new Map<string, Row>();
    const rowOf = (id: string) => {
      let row = rows.get(id);
      if (!row) rows.set(id, (row = { changes: 0, areas: {}, roomNights: 0, viaClaude: 0, days: new Map() }));
      return row;
    };
    const count = (row: Row, area: Area, at: Date, summary: string) => {
      row.changes += 1;
      row.areas[area] = (row.areas[area] ?? 0) + 1;
      if (summary.includes(VIA_CLAUDE)) row.viaClaude += 1;
      const day = dayKey(at);
      row.days.set(day, (row.days.get(day) ?? 0) + 1);
    };
    for (const entry of audit) count(rowOf(entry.actorId!), areaOf(entry.entity), entry.createdAt, entry.summary);
    for (const entry of ledger) {
      const row = rowOf(entry.actorId!);
      count(row, "Rooms", entry.createdAt, entry.summary);
      row.roomNights += entry.nightCount;
    }
    const last = new Map<string, Date>();
    for (const one of [...lastAudit, ...lastLedger]) {
      const at = one._max.createdAt;
      if (one.actorId && at && (!last.get(one.actorId) || last.get(one.actorId)! < at)) last.set(one.actorId, at);
    }

    // Every day in the range, for the little bars.
    const days: string[] = [];
    for (let at = createdAt.gte.getTime(); at < createdAt.lt.getTime(); at += 86_400_000) days.push(dayKey(new Date(at)));

    return {
      days,
      people: people
        .map((person) => {
          const row = rows.get(person.id) ?? { changes: 0, areas: {}, roomNights: 0, viaClaude: 0, days: new Map<string, number>() };
          return {
            ...person,
            changes: row.changes,
            areas: AREAS.filter((area) => row.areas[area]).map((area) => ({ area, count: row.areas[area]! })),
            roomNights: row.roomNights,
            viaClaude: row.viaClaude,
            daysActive: row.days.size,
            perDay: days.map((day) => row.days.get(day) ?? 0),
            lastActive: last.get(person.id) ?? null,
          };
        })
        .sort((a, b) => b.changes - a.changes || (b.lastActive?.getTime() ?? 0) - (a.lastActive?.getTime() ?? 0)),
    };
  }),

  /**
   * Every change in the range, newest first, a page at a time: who, when, what it was about
   * (named and linked), what it said, and its details.
   */
  feed: adminProcedure
    .input(
      rangeInput.extend({
        /** A person's id, or "none" for what clients, imports and OS itself did. */
        actorId: z.string().optional(),
        area: z.enum(AREAS).optional(),
        search: z.string().trim().max(100).optional(),
        /** The time of the last line shown, to go on from. */
        cursor: z.date().nullish(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const PAGE = 100;
      const range = bounds(input);
      const createdAt = { ...range, ...(input.cursor && { lt: input.cursor < range.lt ? input.cursor : range.lt }) };
      // Everyone means the team; what clients, imports and OS itself did is asked for apart.
      const actor = input.actorId === "none" ? { actorId: null } : input.actorId ? { actorId: input.actorId } : { actorId: { not: null } };
      const hidden = await othersPrivateTasks(ctx.db, ctx.session.user.id);
      const words = input.search ? { contains: input.search, mode: "insensitive" as const } : undefined;

      const wantAudit = input.area !== "Rooms";
      const wantLedger = !input.area || input.area === "Rooms";
      const auditWhere: Prisma.AuditEntryWhereInput = {
        createdAt,
        ...actor,
        ...(input.area && { entity: input.area === "Other" ? { notIn: Object.keys(AREA_OF) } : { in: entitiesOf(input.area) } }),
        ...(hidden.length && { NOT: { entity: "Task", entityId: { in: hidden } } }),
        ...(words && { OR: [{ summary: words }, { changes: words }] }),
      };
      const [audit, ledger] = await Promise.all([
        wantAudit
          ? ctx.db.auditEntry.findMany({
              where: auditWhere,
              orderBy: { createdAt: "desc" },
              take: PAGE,
              select: { id: true, createdAt: true, entity: true, entityId: true, summary: true, changes: true, actor: { select: { id: true, name: true, email: true, timeZone: true } } },
            })
          : [],
        wantLedger
          ? ctx.db.ledgerEntry.findMany({
              where: { createdAt, ...actor, ...(words && { OR: [{ summary: words }, { reason: words }, { details: words }] }) },
              orderBy: { createdAt: "desc" },
              take: PAGE,
              select: {
                id: true,
                createdAt: true,
                summary: true,
                reason: true,
                details: true,
                nightCount: true,
                undoneAt: true,
                event: { select: { id: true, name: true } },
                actor: { select: { id: true, name: true, email: true, timeZone: true } },
              },
            })
          : [],
      ]);
      const things = await thingsOf(ctx.db, audit);
      const lines = [
        ...audit.map((entry) => {
          const thing = things.get(`${entry.entity}:${entry.entityId}`) ?? null;
          return {
            id: entry.id,
            at: entry.createdAt,
            actor: entry.actor,
            area: areaOf(entry.entity),
            thing,
            details: entry.changes,
            // Said in the "who" column instead — Claude, and the meeting it came from.
            ...splitVia(entry.summary),
          };
        }),
        ...ledger.map((entry) => ({
          id: entry.id,
          at: entry.createdAt,
          actor: entry.actor,
          area: "Rooms" as Area,
          thing: { name: `${entry.event.name} — inventory`, href: `/events/${entry.event.id}/inventory` } as Thing | null,
          details: [entry.reason ? `Why: ${entry.reason}` : null, entry.details].filter(Boolean).join("\n") || null,
          ...((one) => ({ ...one, summary: `${one.summary}${entry.undoneAt ? " (since undone)" : ""}` }))(splitVia(entry.summary)),
        })),
      ]
        .sort((a, b) => b.at.getTime() - a.at.getTime())
        .slice(0, PAGE);
      const more = audit.length === PAGE || ledger.length === PAGE;
      return { lines, nextBefore: more && lines.length ? lines.at(-1)!.at : null };
    }),
});
