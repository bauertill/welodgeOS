-- The arriving flight, apart from the landing time; and why a stay ends before its room's booking.
CREATE TYPE "StayEndReason" AS ENUM ('NEXT_GUEST', 'GAP', 'EARLY_DEPARTURE');
ALTER TABLE "RoomingStay" ADD COLUMN "arrivalFlight" TEXT;
ALTER TABLE "RoomingStay" ADD COLUMN "endReason" "StayEndReason";
