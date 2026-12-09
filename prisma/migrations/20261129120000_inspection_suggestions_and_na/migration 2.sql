-- CreateEnum
CREATE TYPE "SuggestionStatus" AS ENUM ('PENDING', 'APPROVED', 'DECLINED');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'CHECKLIST_SUGGESTION';

-- AlterTable
ALTER TABLE "InspectionResult" ADD COLUMN     "notApplicable" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Property" ADD COLUMN     "checklist" JSONB;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "approvesChecklists" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ChecklistSuggestion" (
    "id" TEXT NOT NULL,
    "inspectionId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "categoryId" TEXT,
    "itemId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "expected" INTEGER,
    "status" "SuggestionStatus" NOT NULL DEFAULT 'PENDING',
    "suggestedById" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChecklistSuggestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChecklistSuggestion_status_idx" ON "ChecklistSuggestion"("status");

-- CreateIndex
CREATE INDEX "ChecklistSuggestion_inspectionId_idx" ON "ChecklistSuggestion"("inspectionId");

-- AddForeignKey
ALTER TABLE "ChecklistSuggestion" ADD CONSTRAINT "ChecklistSuggestion_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "Inspection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChecklistSuggestion" ADD CONSTRAINT "ChecklistSuggestion_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChecklistSuggestion" ADD CONSTRAINT "ChecklistSuggestion_suggestedById_fkey" FOREIGN KEY ("suggestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChecklistSuggestion" ADD CONSTRAINT "ChecklistSuggestion_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Who approves checklist suggestions to begin with (the owner, 2026-11-29: "Ami would have the
-- power to approve the edits"): Ami, and the owner, who can then change who else does.
UPDATE "User" SET "approvesChecklists" = true WHERE lower("email") IN ('ami@welodge.net', 'brandon@welodge.net');
