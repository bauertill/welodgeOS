-- AlterTable
ALTER TABLE "Event" ADD COLUMN "travelByBike" BOOLEAN NOT NULL DEFAULT true;

-- Alpes 2030 without bike times (the owner, 2026-12-17)
UPDATE "Event" SET "travelByBike" = false WHERE "name" = 'Alpes 2030';
