-- Operations overview (doc §6.13, §6.14, the team 2026-12-16): a guest-change cleaning ticked off
-- once arranged, a stay that needs a parking space, and an extra-night request confirmed with the
-- hotel and with the client, each on its own.
ALTER TABLE "RoomingStay" ADD COLUMN "turnoverArrangedAt" TIMESTAMP(3), ADD COLUMN "parking" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "OpsCase" ADD COLUMN "hotelConfirmedAt" TIMESTAMP(3), ADD COLUMN "clientConfirmedAt" TIMESTAMP(3);
