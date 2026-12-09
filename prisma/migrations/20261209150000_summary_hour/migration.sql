-- Each person's hour for the daily email (8:00 unless they choose).
ALTER TABLE "User" ADD COLUMN "summaryHour" INTEGER NOT NULL DEFAULT 8;
-- The owner, 2026-12-09: Ami's at 14:00, Tokyo time.
UPDATE "User" SET "summaryHour" = 14 WHERE "email" = 'ami@welodge.net';
