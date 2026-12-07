-- Tasks Claude adds are marked, and have no requester (the owner, 2026-12-07).
ALTER TABLE "Task" ADD COLUMN "addedByClaude" BOOLEAN NOT NULL DEFAULT false;

-- The tasks Claude added before this: their "Task added" history line says "via Claude".
-- Their requester was the person talking to Claude; it is cleared, so they are no longer told when the task moves.
UPDATE "Task" t
SET "addedByClaude" = true, "requestedById" = NULL
WHERE EXISTS (
  SELECT 1 FROM "AuditEntry" a
  WHERE a."entity" = 'Task' AND a."entityId" = t."id"
    AND a."summary" LIKE 'Task added:%— via Claude'
);
