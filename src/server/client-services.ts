import type { Prisma, PrismaClient } from "generated/prisma";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * The services written into a request's agreement (doc §4.15, the owner 2026-12-10: "optional, it
 * can go into the agreement, not always"): ticked for the agreement, sold through us, not declined,
 * and in the agreement's own currency — a service in another currency cannot be added to its total.
 */
export function agreementServices(db: Db, salesRequestId: string, currency: string) {
  return db.clientService.findMany({
    where: { salesRequestId, inAgreement: true, payment: "THROUGH_US", status: { in: ["PROPOSED", "ACCEPTED"] }, currency },
    orderBy: { createdAt: "asc" },
    include: { lines: { orderBy: { position: "asc" } } },
  });
}

/** What the client pays for these services. */
export const servicesTotal = (services: { lines: { quantity: number; priceCents: number }[] }[]) =>
  services.reduce((sum, service) => sum + service.lines.reduce((s, line) => s + line.quantity * line.priceCents, 0), 0);
