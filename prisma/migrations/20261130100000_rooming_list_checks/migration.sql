-- CreateEnum
CREATE TYPE "ConfirmedHow" AS ENUM ('CALL', 'VISIT');

-- CreateTable
CREATE TABLE "RoomingListCheck" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "arrivalDay" DATE NOT NULL,
    "how" "ConfirmedHow",
    "note" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "confirmedById" TEXT,
    "taskId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoomingListCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RoomingListCheck_taskId_key" ON "RoomingListCheck"("taskId");

-- CreateIndex
CREATE UNIQUE INDEX "RoomingListCheck_eventId_propertyId_arrivalDay_key" ON "RoomingListCheck"("eventId", "propertyId", "arrivalDay");

-- AddForeignKey
ALTER TABLE "RoomingListCheck" ADD CONSTRAINT "RoomingListCheck_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomingListCheck" ADD CONSTRAINT "RoomingListCheck_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomingListCheck" ADD CONSTRAINT "RoomingListCheck_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomingListCheck" ADD CONSTRAINT "RoomingListCheck_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

