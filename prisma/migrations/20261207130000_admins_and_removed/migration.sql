-- Admins add and remove team members (the owner, 2026-12-07); a removed member cannot sign in.
ALTER TABLE "User" ADD COLUMN "admin" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "removedAt" TIMESTAMP(3);

-- The first admins, as the owner named them: Brandon, Ami and Volki.
UPDATE "User" SET "admin" = true WHERE lower("email") IN ('brandon@welodge.net', 'ami@welodge.net', 'volki@welodge.net');
