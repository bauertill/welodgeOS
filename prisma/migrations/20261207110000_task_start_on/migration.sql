-- A task can start on a later day, kept off the board until then (the owner, 2026-12-07).
ALTER TABLE "Task" ADD COLUMN "startOn" DATE;
