-- The 14:00 task email is folded into everyone's 8:00 morning email (the owner, 2026-12-07).
ALTER TABLE "User" DROP COLUMN "taskDigest";
ALTER TABLE "User" DROP COLUMN "taskDigestSentAt";
