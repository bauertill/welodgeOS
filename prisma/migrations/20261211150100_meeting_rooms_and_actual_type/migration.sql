-- Room types already entered as meeting rooms ("Meeting room Leme …") become meeting rooms.
UPDATE "RoomCategory" SET "kind" = 'MEETING_ROOM' WHERE "kind" = 'ROOM' AND "name" ILIKE '%meeting room%';
-- Run of house: the room type the hotel actually gave the room (Ami, 2026-12-11).
ALTER TABLE "RoomSlot" ADD COLUMN "actualRoomType" TEXT;
