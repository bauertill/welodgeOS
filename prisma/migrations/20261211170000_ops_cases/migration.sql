-- Call log and additional requests on Operations (Ami, 2026-12-11).
-- CreateEnum
CREATE TYPE "OpsCaseKind" AS ENUM ('ISSUE', 'REQUEST');

-- CreateEnum
CREATE TYPE "OpsCaseStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'DONE', 'DECLINED');

-- CreateEnum
CREATE TYPE "OpsCaseUrgency" AS ENUM ('URGENT', 'NORMAL', 'LOW');

-- CreateEnum
CREATE TYPE "OpsChannel" AS ENUM ('CALL', 'WHATSAPP', 'EMAIL', 'IN_PERSON', 'OTHER');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'OPS_CASE';

-- CreateTable
CREATE TABLE "OpsCase" (
    "id" TEXT NOT NULL,
    "kind" "OpsCaseKind" NOT NULL,
    "eventId" TEXT NOT NULL,
    "propertyId" TEXT,
    "slotId" TEXT,
    "stayId" TEXT,
    "clientId" TEXT,
    "reportedBy" TEXT,
    "channel" "OpsChannel",
    "title" TEXT NOT NULL,
    "details" TEXT,
    "urgency" "OpsCaseUrgency" NOT NULL DEFAULT 'NORMAL',
    "status" "OpsCaseStatus" NOT NULL DEFAULT 'OPEN',
    "requestType" TEXT,
    "fromDate" DATE,
    "toDate" DATE,
    "costCents" INTEGER,
    "priceCents" INTEGER,
    "currency" TEXT,
    "assigneeId" TEXT,
    "createdById" TEXT,
    "defectId" TEXT,
    "reportedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OpsCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpsCaseNote" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "status" "OpsCaseStatus",
    "byId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OpsCaseNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OpsCase_defectId_key" ON "OpsCase"("defectId");

-- CreateIndex
CREATE INDEX "OpsCase_eventId_kind_status_idx" ON "OpsCase"("eventId", "kind", "status");

-- CreateIndex
CREATE INDEX "OpsCaseNote_caseId_idx" ON "OpsCaseNote"("caseId");

-- AddForeignKey
ALTER TABLE "OpsCase" ADD CONSTRAINT "OpsCase_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpsCase" ADD CONSTRAINT "OpsCase_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpsCase" ADD CONSTRAINT "OpsCase_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "RoomSlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpsCase" ADD CONSTRAINT "OpsCase_stayId_fkey" FOREIGN KEY ("stayId") REFERENCES "RoomingStay"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpsCase" ADD CONSTRAINT "OpsCase_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpsCase" ADD CONSTRAINT "OpsCase_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpsCase" ADD CONSTRAINT "OpsCase_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpsCase" ADD CONSTRAINT "OpsCase_defectId_fkey" FOREIGN KEY ("defectId") REFERENCES "Defect"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpsCaseNote" ADD CONSTRAINT "OpsCaseNote_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "OpsCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpsCaseNote" ADD CONSTRAINT "OpsCaseNote_byId_fkey" FOREIGN KEY ("byId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

