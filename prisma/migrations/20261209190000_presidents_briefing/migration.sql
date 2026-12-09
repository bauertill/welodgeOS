-- The President's Briefing (the owner, 2026-12-09): seen only by Volki, Raphael and Brandon.
ALTER TABLE "User" ADD COLUMN "briefing" BOOLEAN NOT NULL DEFAULT false;
UPDATE "User" SET "briefing" = true WHERE lower("email") IN ('volki@welodge.net', 'raphael@welodge.net', 'brandon@welodge.net');
