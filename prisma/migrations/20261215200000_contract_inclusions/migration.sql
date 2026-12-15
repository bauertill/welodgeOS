-- What a supplier contract includes (doc §7.1, the team 2026-12-15).
-- CreateEnum
CREATE TYPE "InclusionKind" AS ENUM ('INCLUDED', 'IN_UNIT', 'SHARED', 'EXTRA');

-- CreateEnum
CREATE TYPE "InclusionSource" AS ENUM ('CONTRACT', 'COST_ANALYSIS', 'MEETING', 'EMAIL', 'OTHER');

-- CreateTable
CREATE TABLE "ContractInclusion" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "kind" "InclusionKind" NOT NULL,
    "item" TEXT NOT NULL,
    "details" TEXT,
    "quantity" INTEGER,
    "costCents" INTEGER,
    "currency" TEXT,
    "costPer" TEXT,
    "propertyId" TEXT,
    "categoryId" TEXT,
    "source" "InclusionSource" NOT NULL DEFAULT 'CONTRACT',
    "agreedOn" DATE,
    "sourceUrl" TEXT,
    "toDecide" BOOLEAN NOT NULL DEFAULT false,
    "onChecklist" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractInclusion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContractInclusion_contractId_idx" ON "ContractInclusion"("contractId");

-- CreateIndex
CREATE INDEX "ContractInclusion_propertyId_idx" ON "ContractInclusion"("propertyId");

-- AddForeignKey
ALTER TABLE "ContractInclusion" ADD CONSTRAINT "ContractInclusion_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractInclusion" ADD CONSTRAINT "ContractInclusion_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractInclusion" ADD CONSTRAINT "ContractInclusion_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "RoomCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractInclusion" ADD CONSTRAINT "ContractInclusion_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

