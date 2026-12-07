-- The 14:00 email of new tasks (the owner, 2026-12-07) — chosen per person on their profile.
ALTER TABLE "User" ADD COLUMN "taskDigest" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "taskDigestSentAt" TIMESTAMP(3);

-- Switched on for Ami, who asked for it through the owner.
UPDATE "User" SET "taskDigest" = true WHERE lower("email") = 'ami@welodge.net';
