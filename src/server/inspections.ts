import type { Prisma, TaskStatus } from "generated/prisma";

import { followDefect } from "~/server/ops-cases";

/**
 * A defect's task moved on (doc §6.10): done means the defect is fixed and
 * waits to be checked; reopened, it is to fix again. Called from the task's own
 * update, so it holds however the task is moved — board, list or Claude.
 */
export async function settleDefectForTask(tx: Prisma.TransactionClient, taskId: string, status: TaskStatus) {
  const defect = await tx.defect.findUnique({ where: { taskId }, select: { id: true, status: true } });
  if (!defect) return;
  if (status === "DONE" && defect.status === "OPEN") await tx.defect.update({ where: { id: defect.id }, data: { status: "FIXED", fixedAt: new Date() } });
  if (status !== "DONE" && defect.status === "FIXED") await tx.defect.update({ where: { id: defect.id }, data: { status: "OPEN", fixedAt: null } });
  await followDefect(tx, defect.id, null);
}

/**
 * An inspection's task moved to In progress — on the board, the list or by Claude
 * (doc §6.10): the inspection is under way too, as if started on the inspection.
 * Done is not passed on: an inspection is finished on the inspection, where its
 * answers are.
 */
export async function settleInspectionForTask(tx: Prisma.TransactionClient, taskId: string, status: TaskStatus, userId: string) {
  if (status !== "IN_PROGRESS") return;
  const inspection = await tx.inspection.findUnique({ where: { taskId }, select: { id: true, status: true, inspectorId: true } });
  if (inspection?.status !== "PLANNED") return;
  await tx.inspection.update({ where: { id: inspection.id }, data: { status: "IN_PROGRESS", startedAt: new Date(), inspectorId: inspection.inspectorId ?? userId } });
}
