-- CreateEnum
CREATE TYPE "DefectSource" AS ENUM ('TEAM', 'GUEST', 'GUEST_CHECK_IN');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'GUEST_ISSUE';

-- AlterTable
ALTER TABLE "Defect" ADD COLUMN     "reporterName" TEXT,
ADD COLUMN     "source" "DefectSource" NOT NULL DEFAULT 'TEAM',
ADD COLUMN     "stayId" TEXT;

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "emergencyNumbers" TEXT;

-- AlterTable
ALTER TABLE "RoomingStay" ADD COLUMN     "guestEmail" TEXT,
ADD COLUMN     "guestLinkSentAt" TIMESTAMP(3),
ADD COLUMN     "guestToken" TEXT,
ADD COLUMN     "reportConfirmedAt" TIMESTAMP(3),
ADD COLUMN     "reportOpenedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "GuestRoomInfo" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,
    "entranceCode" TEXT,
    "roomCode" TEXT,
    "wifiName" TEXT,
    "wifiPassword" TEXT,
    "notes" TEXT,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GuestRoomInfo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GuestRoomInfo_eventId_slotId_key" ON "GuestRoomInfo"("eventId", "slotId");

-- CreateIndex
CREATE UNIQUE INDEX "RoomingStay_guestToken_key" ON "RoomingStay"("guestToken");

-- AddForeignKey
ALTER TABLE "GuestRoomInfo" ADD CONSTRAINT "GuestRoomInfo_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestRoomInfo" ADD CONSTRAINT "GuestRoomInfo_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "RoomSlot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestRoomInfo" ADD CONSTRAINT "GuestRoomInfo_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Defect" ADD CONSTRAINT "Defect_stayId_fkey" FOREIGN KEY ("stayId") REFERENCES "RoomingStay"("id") ON DELETE SET NULL ON UPDATE CASCADE;

