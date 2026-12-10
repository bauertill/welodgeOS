-- Parking spaces as their own kind of room type (Ami, 2026-12-10).
CREATE TYPE "RoomKind" AS ENUM ('ROOM', 'PARKING');
ALTER TABLE "RoomCategory" ADD COLUMN "kind" "RoomKind" NOT NULL DEFAULT 'ROOM';
-- Room types already entered as parking ("Parking (per vehicle)") become parking spaces.
UPDATE "RoomCategory" SET "kind" = 'PARKING' WHERE "name" ILIKE '%parking%';
