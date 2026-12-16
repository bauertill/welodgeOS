-- What is included at a property for an event, for ops (doc §6.15, the team 2026-12-15).
-- CreateEnum
CREATE TYPE "OpsDetailKind" AS ENUM ('INCLUDED', 'IN_UNIT', 'SHARED', 'EXTRA');

-- CreateEnum
CREATE TYPE "OpsDetailSource" AS ENUM ('CONTRACT', 'COST_ANALYSIS', 'MEETING', 'EMAIL', 'OTHER');

-- CreateTable
CREATE TABLE "OpsDetail" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "kind" "OpsDetailKind" NOT NULL,
    "item" TEXT NOT NULL,
    "details" TEXT,
    "quantity" INTEGER,
    "costCents" INTEGER,
    "currency" TEXT,
    "costPer" TEXT,
    "categoryId" TEXT,
    "source" "OpsDetailSource" NOT NULL DEFAULT 'MEETING',
    "agreedOn" DATE,
    "sourceUrl" TEXT,
    "toDecide" BOOLEAN NOT NULL DEFAULT false,
    "onChecklist" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OpsDetail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OpsDetail_eventId_propertyId_idx" ON "OpsDetail"("eventId", "propertyId");

-- CreateIndex
CREATE INDEX "OpsDetail_propertyId_idx" ON "OpsDetail"("propertyId");

-- AddForeignKey
ALTER TABLE "OpsDetail" ADD CONSTRAINT "OpsDetail_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpsDetail" ADD CONSTRAINT "OpsDetail_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpsDetail" ADD CONSTRAINT "OpsDetail_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "RoomCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpsDetail" ADD CONSTRAINT "OpsDetail_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

