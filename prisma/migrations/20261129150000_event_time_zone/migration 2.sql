-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "timeZone" TEXT;


-- LA28 is in Los Angeles.
UPDATE "Event" SET "timeZone" = 'America/Los_Angeles' WHERE "name" ILIKE 'LA28%';
