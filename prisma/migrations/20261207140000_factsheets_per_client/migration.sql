-- A property can have several factsheets, one per client say (the owner, 2026-12-07).
CREATE TABLE "Factsheet" (
    "id" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "clientId" TEXT,
    "token" TEXT,
    "madeAt" TIMESTAMP(3),
    "eventId" TEXT,
    "content" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Factsheet_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Factsheet_token_key" ON "Factsheet"("token");
CREATE INDEX "Factsheet_propertyId_idx" ON "Factsheet"("propertyId");
CREATE INDEX "Factsheet_clientId_idx" ON "Factsheet"("clientId");

ALTER TABLE "Factsheet" ADD CONSTRAINT "Factsheet_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Factsheet" ADD CONSTRAINT "Factsheet_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Factsheet" ADD CONSTRAINT "Factsheet_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Factsheet" ADD CONSTRAINT "Factsheet_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Each property's factsheet so far becomes its general one, link unchanged, so one already sent keeps working.
INSERT INTO "Factsheet" ("id", "propertyId", "name", "token", "madeAt", "eventId", "content", "createdAt", "updatedAt")
SELECT 'fs' || md5(random()::text || "id"), "id", 'General', "factsheetToken", "factsheetMadeAt", "factsheetEventId", "factsheetContent", COALESCE("factsheetMadeAt", CURRENT_TIMESTAMP), CURRENT_TIMESTAMP
FROM "Property"
WHERE "factsheetToken" IS NOT NULL OR "factsheetContent" IS NOT NULL;

ALTER TABLE "Property" DROP CONSTRAINT IF EXISTS "Property_factsheetEventId_fkey";
DROP INDEX IF EXISTS "Property_factsheetToken_key";
ALTER TABLE "Property" DROP COLUMN "factsheetToken",
DROP COLUMN "factsheetMadeAt",
DROP COLUMN "factsheetEventId",
DROP COLUMN "factsheetContent";
