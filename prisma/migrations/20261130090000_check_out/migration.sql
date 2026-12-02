-- CreateEnum
CREATE TYPE "InspectionKind" AS ENUM ('CHECK_IN', 'CHECK_OUT');

-- CreateEnum
CREATE TYPE "CheckoutCall" AS ENUM ('CHARGE', 'WEAR', 'BEFORE');

-- AlterTable
ALTER TABLE "Inspection" ADD COLUMN     "baselineId" TEXT,
ADD COLUMN     "kind" "InspectionKind" NOT NULL DEFAULT 'CHECK_IN',
ADD COLUMN     "stayId" TEXT;

-- AlterTable
ALTER TABLE "RoomingStay" ADD COLUMN     "checkedOutAt" TIMESTAMP(3),
ADD COLUMN     "keyReturned" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "CheckoutDecision" (
    "inspectionId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "call" "CheckoutCall" NOT NULL,
    "note" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckoutDecision_pkey" PRIMARY KEY ("inspectionId","key")
);

-- AddForeignKey
ALTER TABLE "CheckoutDecision" ADD CONSTRAINT "CheckoutDecision_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "Inspection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutDecision" ADD CONSTRAINT "CheckoutDecision_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inspection" ADD CONSTRAINT "Inspection_stayId_fkey" FOREIGN KEY ("stayId") REFERENCES "RoomingStay"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inspection" ADD CONSTRAINT "Inspection_baselineId_fkey" FOREIGN KEY ("baselineId") REFERENCES "Inspection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

