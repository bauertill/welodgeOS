import { randomBytes } from "crypto";
import { type Prisma, type PrismaClient } from "generated/prisma";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { changesBetween, linesFrom, totalsOf, type CaExtra, type CaSection, type CaService, type CaSnapshot } from "~/lib/cost-analysis";
import { dayKey } from "~/lib/dates";
import { paymentAmount, percent } from "~/lib/finance";
import { extraTotal, extraUnits } from "~/lib/offers";
import { agreementServices } from "~/server/client-services";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "~/server/api/trpc";
import { logAudit } from "~/server/audit";

type Db = PrismaClient | Prisma.TransactionClient;

const asService = (service: { title: string; inAgreement: boolean; lines: { description: string; unit: string | null; quantity: number; priceCents: number }[] }): CaService => {
  const lines = service.lines.map((line) => ({ description: line.description, unit: line.unit, quantity: line.quantity, priceCents: line.priceCents, totalCents: line.quantity * line.priceCents }));
  return { title: service.title, inAgreement: service.inAgreement, lines, totalCents: lines.reduce((sum, line) => sum + line.totalCents, 0) };
};

/**
 * The request a client's cost analysis belongs to (doc §4.14): the one with the main agreement.
 * An addendum's is its contract's request, so both show the same booking.
 */
async function rootOf(db: Db, salesRequestId: string) {
  const request = await db.salesRequest.findUnique({
    where: { id: salesRequestId },
    select: { id: true, amendsContract: { select: { salesRequestId: true } } },
  });
  if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "That sales request no longer exists." });
  return request.amendsContract?.salesRequestId ?? request.id;
}

const nightSelect = {
  slotId: true,
  date: true,
  sellPriceCents: true,
  sellCurrency: true,
  salesState: true,
  slot: { select: { category: { select: { name: true, property: { select: { name: true, city: true } } } } } },
} as const;

type NightRow = Prisma.RoomNightGetPayload<{ select: typeof nightSelect }>;

const asNights = (rows: NightRow[], note?: (row: NightRow) => string | null) =>
  rows.map((row) => ({
    slotId: row.slotId,
    date: dayKey(row.date),
    rateCents: row.sellPriceCents ?? 0,
    property: row.slot.category.property.name,
    city: row.slot.category.property.city,
    roomType: row.slot.category.name,
    note: note?.(row) ?? null,
  }));

/**
 * The cost analysis as it stands (doc §4.14): the main agreement, then each addendum in the
 * order made, each from the room-nights sold under it; then anything the client holds that is
 * not under an agreement yet, so nothing booked on the fly is missed.
 */
export async function costAnalysisOf(db: Db, rootId: string): Promise<CaSnapshot> {
  const root = await db.salesRequest.findUniqueOrThrow({
    where: { id: rootId },
    select: { id: true, tradeName: true, client: { select: { name: true } }, event: { select: { name: true } } },
  });
  const contractInclude = {
    payments: { orderBy: { dueOn: "asc" } },
    offer: { select: { extras: { orderBy: { position: "asc" } } } },
    addenda: { orderBy: { createdAt: "asc" }, select: { id: true } },
  } satisfies Prisma.ContractInclude;
  const mains = await db.contract.findMany({
    where: { salesRequestId: rootId, party: "CLIENT" },
    orderBy: { createdAt: "asc" },
    include: contractInclude,
  });
  const addendumRequestIds = mains.flatMap((contract) => contract.addenda.map((one) => one.id));
  const addenda = addendumRequestIds.length
    ? await db.contract.findMany({ where: { salesRequestId: { in: addendumRequestIds }, party: "CLIENT" }, orderBy: { createdAt: "asc" }, include: contractInclude })
    : [];

  const sections: CaSection[] = [];
  /** Services already in an agreement's section. */
  const shown = new Set<string>();
  const contracts = [...mains.map((c, i) => ({ c, title: mains.length > 1 ? `Main agreement ${i + 1}` : "Main agreement" })), ...addenda.map((c, i) => ({ c, title: `Addendum ${i + 1}` }))];
  for (const { c, title } of contracts) {
    const nights = await db.roomNight.findMany({ where: { salesContractId: c.id, salesState: "SOLD" }, select: nightSelect });
    const lines = linesFrom(asNights(nights));
    const extras: CaExtra[] = (c.offer?.extras ?? []).map((extra) => ({
      name: extra.name,
      forWhat: extra.forWhat,
      quantity: extra.quantity,
      per: extra.per,
      fromDate: dayKey(extra.fromDate),
      untilDate: dayKey(extra.untilDate),
      units: extraUnits(extra),
      rateCents: extra.rateCents,
      totalCents: extraTotal(extra),
    }));
    // Services written into this agreement (doc §4.15): in its total, so its payments cover them.
    const currency = c.currency ?? nights.find((n) => n.sellCurrency)?.sellCurrency ?? "USD";
    const services = c.salesRequestId ? (await agreementServices(db, c.salesRequestId, currency)).map(asService) : [];
    for (const service of services) shown.add(service.title + "|" + c.salesRequestId);
    const netCents = lines.reduce((sum, line) => sum + line.totalCents, 0) + extras.reduce((sum, extra) => sum + extra.totalCents, 0) + services.reduce((sum, service) => sum + service.totalCents, 0);
    sections.push({
      key: c.id,
      title,
      contractName: c.name,
      signedOn: c.signedOn ? dayKey(c.signedOn) : null,
      currency: c.currency ?? nights.find((n) => n.sellCurrency)?.sellCurrency ?? "USD",
      lines,
      extras,
      services,
      roomNights: nights.length,
      netCents,
      signedNetCents: c.totalCents,
      taxCents: c.taxCents,
      payments: c.payments.map((payment) => ({
        description: payment.description,
        dueOn: dayKey(payment.dueOn),
        percent: percent(payment.percentBasisPoints),
        amountCents: paymentAmount(payment, c),
        status: payment.status,
        paidOn: payment.paidOn ? dayKey(payment.paidOn) : null,
      })),
    });
  }

  // Held for the client under the booking's requests but under none of its agreements yet.
  const requestIds = [rootId, ...addendumRequestIds];
  const contractIds = contracts.map(({ c }) => c.id);
  const loose = await db.roomNight.findMany({
    where: {
      salesRequestId: { in: requestIds },
      OR: [{ salesState: { in: ["BLOCKED", "REQUESTED"] } }, { salesState: "SOLD", OR: [{ salesContractId: null }, { salesContractId: { notIn: contractIds } }] }],
    },
    select: nightSelect,
  });
  if (loose.length) {
    const labels: Record<string, string> = { BLOCKED: "Blocked", REQUESTED: "Requested", SOLD: "Sold, no agreement" };
    const byCurrency = new Map<string, NightRow[]>();
    for (const night of loose) {
      const currency = night.sellCurrency ?? sections[0]?.currency ?? "USD";
      byCurrency.set(currency, [...(byCurrency.get(currency) ?? []), night]);
    }
    for (const [currency, nights] of byCurrency) {
      const lines = linesFrom(asNights(nights, (row) => labels[row.salesState] ?? null));
      sections.push({
        key: `pending-${currency}`,
        title: byCurrency.size > 1 ? `Not under an agreement yet (${currency})` : "Not under an agreement yet",
        contractName: null,
        signedOn: null,
        currency,
        lines,
        extras: [],
        roomNights: nights.length,
        netCents: lines.reduce((sum, line) => sum + line.totalCents, 0),
        signedNetCents: null,
        taxCents: null,
        payments: [],
      });
    }
  }

  // Services the client accepted and pays us for, outside any agreement (doc §4.15, the owner 2026-12-10:
  // "it should be added to the cost analysis as well") — a section per currency.
  const accepted = await db.clientService.findMany({
    where: { salesRequestId: { in: requestIds }, payment: "THROUGH_US", status: "ACCEPTED" },
    orderBy: { createdAt: "asc" },
    include: { lines: { orderBy: { position: "asc" } } },
  });
  const outside = new Map<string, CaService[]>();
  for (const service of accepted) {
    if (shown.has(service.title + "|" + service.salesRequestId)) continue;
    outside.set(service.currency, [...(outside.get(service.currency) ?? []), asService({ ...service, inAgreement: false })]);
  }
  for (const [currency, services] of outside) {
    sections.push({
      key: `services-${currency}`,
      title: outside.size > 1 ? `Additional services (${currency})` : "Additional services",
      contractName: null,
      signedOn: null,
      currency,
      lines: [],
      extras: [],
      services,
      roomNights: 0,
      netCents: services.reduce((sum, service) => sum + service.totalCents, 0),
      signedNetCents: null,
      taxCents: null,
      payments: [],
    });
  }

  return { clientName: root.tradeName?.trim() || root.client.name, eventName: root.event?.name ?? null, sections, totals: totalsOf(sections) };
}

export const costAnalysisRouter = createTRPCRouter({
  /** The cost analysis now, its saved versions, and what changed since the last one (doc §4.14). */
  forRequest: protectedProcedure.input(z.object({ salesRequestId: z.string() })).query(async ({ ctx, input }) => {
    const rootId = await rootOf(ctx.db, input.salesRequestId);
    const [now, saved] = await Promise.all([
      costAnalysisOf(ctx.db, rootId),
      ctx.db.costAnalysisVersion.findMany({
        where: { salesRequestId: rootId },
        orderBy: { number: "asc" },
        select: { id: true, number: true, note: true, snapshot: true, shareToken: true, sharedAt: true, createdAt: true, createdBy: { select: { name: true, email: true } } },
      }),
    ]);
    const versions = saved.map((version, index) => {
      const snapshot = version.snapshot as unknown as CaSnapshot;
      const before = index > 0 ? (saved[index - 1]!.snapshot as unknown as CaSnapshot) : null;
      return { ...version, snapshot, changes: before ? changesBetween(before, snapshot) : null };
    });
    const last = versions.at(-1);
    return {
      rootId,
      isRoot: rootId === input.salesRequestId,
      now,
      versions: versions.reverse(),
      changesSinceLast: last ? changesBetween(last.snapshot, now) : null,
    };
  }),

  /** Keep the cost analysis as it stands, as version n — typically when it is sent to the client. */
  saveVersion: protectedProcedure
    .input(z.object({ salesRequestId: z.string(), note: z.string().trim().max(200).optional() }))
    .mutation(async ({ ctx, input }) => {
      const rootId = await rootOf(ctx.db, input.salesRequestId);
      const snapshot = await costAnalysisOf(ctx.db, rootId);
      if (!snapshot.sections.length) throw new TRPCError({ code: "BAD_REQUEST", message: "There is nothing to save yet: no agreement and no rooms held for the client." });
      return ctx.db.$transaction(async (tx) => {
        const last = await tx.costAnalysisVersion.findFirst({ where: { salesRequestId: rootId }, orderBy: { number: "desc" }, select: { number: true } });
        const number = (last?.number ?? 0) + 1;
        const version = await tx.costAnalysisVersion.create({
          data: { salesRequestId: rootId, number, note: input.note || null, snapshot: snapshot as unknown as Prisma.InputJsonValue, createdById: ctx.session.user.id },
          select: { id: true, number: true },
        });
        await logAudit(tx, {
          actorId: ctx.session.user.id,
          entity: "SalesRequest",
          entityId: rootId,
          summary: `Cost analysis version ${number} saved${input.note ? ` — ${input.note}` : ""}`,
        });
        return version;
      });
    }),

  /** A link for the client to a saved version — no sign-in; it prints or saves as a PDF. */
  share: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const before = await ctx.db.costAnalysisVersion.findUniqueOrThrow({ where: { id: input.id }, select: { shareToken: true, sharedAt: true } });
    if (before.shareToken) return { shareToken: before.shareToken };
    const version = await ctx.db.costAnalysisVersion.update({
      where: { id: input.id },
      data: { shareToken: randomBytes(24).toString("base64url"), sharedAt: before.sharedAt ?? new Date() },
      select: { shareToken: true, number: true, salesRequestId: true },
    });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: version.salesRequestId, summary: `Cost analysis version ${version.number} shared as a link` });
    return { shareToken: version.shareToken! };
  }),

  unshare: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const version = await ctx.db.costAnalysisVersion.update({ where: { id: input.id }, data: { shareToken: null }, select: { number: true, salesRequestId: true } });
    await logAudit(ctx.db, { actorId: ctx.session.user.id, entity: "SalesRequest", entityId: version.salesRequestId, summary: `Cost analysis version ${version.number}: link switched off` });
    return { ok: true };
  }),

  /** A shared version, opened by the client from its link. */
  shared: publicProcedure.input(z.object({ token: z.string().min(20).max(100) })).query(async ({ ctx, input }) => {
    const version = await ctx.db.costAnalysisVersion.findUnique({
      where: { shareToken: input.token },
      select: { number: true, createdAt: true, snapshot: true, createdBy: { select: { name: true } } },
    });
    if (!version) throw new TRPCError({ code: "NOT_FOUND", message: "This cost analysis is not shared any more." });
    return { number: version.number, savedOn: version.createdAt, preparedBy: version.createdBy?.name ?? null, snapshot: version.snapshot as unknown as CaSnapshot };
  }),
});
