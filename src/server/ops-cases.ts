import type { Prisma, PrismaClient } from "generated/prisma";

/**
 * A call-log entry made a defect — or a problem the guests sent from their room page — follows its
 * defect (doc §6.14): fixed, it is in progress; fixed and checked, it is solved. Each move is a line
 * in its history.
 */
export async function followDefect(db: Prisma.TransactionClient | PrismaClient, defectId: string, actorId: string | null) {
  const found = await db.opsCase.findUnique({ where: { defectId }, select: { id: true, status: true, defect: { select: { status: true } } } });
  if (!found?.defect) return;
  const next = found.defect.status === "CHECKED" ? "DONE" : found.defect.status === "FIXED" && found.status === "OPEN" ? "IN_PROGRESS" : null;
  if (!next || next === found.status) return;
  await db.opsCase.update({ where: { id: found.id }, data: { status: next, closedAt: next === "DONE" ? new Date() : null } });
  await db.opsCaseNote.create({ data: { caseId: found.id, text: next === "DONE" ? "The defect is fixed and checked." : "The defect is said to be fixed — to be checked.", status: next, byId: actorId } });
}
