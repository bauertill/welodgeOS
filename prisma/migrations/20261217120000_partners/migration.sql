CREATE TYPE "PartnerKind" AS ENUM ('CITY', 'TOURISM', 'PERMITS', 'POLICE', 'ORGANISING_COMMITTEE', 'GOVERNMENT', 'VENUE', 'COMMUNITY', 'OTHER');
CREATE TYPE "PartnerTopicStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'AGREED', 'STALLED', 'CLOSED');

CREATE TABLE "Partner" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "PartnerKind" NOT NULL DEFAULT 'OTHER',
    "about" TEXT,
    "website" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Partner_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Partner_eventId_name_key" ON "Partner"("eventId", "name");
CREATE INDEX "Partner_eventId_idx" ON "Partner"("eventId");
ALTER TABLE "Partner" ADD CONSTRAINT "Partner_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PartnerContact" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "partnerId" TEXT NOT NULL,
    CONSTRAINT "PartnerContact_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PartnerContact_partnerId_idx" ON "PartnerContact"("partnerId");
ALTER TABLE "PartnerContact" ADD CONSTRAINT "PartnerContact_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PartnerTopic" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" "PartnerTopicStatus" NOT NULL DEFAULT 'OPEN',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PartnerTopic_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PartnerTopic_partnerId_idx" ON "PartnerTopic"("partnerId");
ALTER TABLE "PartnerTopic" ADD CONSTRAINT "PartnerTopic_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Update" ADD COLUMN "partnerId" TEXT;
ALTER TABLE "Update" ADD CONSTRAINT "Update_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "Update_partnerId_idx" ON "Update"("partnerId");

ALTER TABLE "Task" ADD COLUMN "partnerId" TEXT;
ALTER TABLE "Task" ADD CONSTRAINT "Task_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Task_partnerId_idx" ON "Task"("partnerId");
