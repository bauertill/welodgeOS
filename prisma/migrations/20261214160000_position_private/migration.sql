-- An event's Position tab is for management only (the owner, 2026-12-14): Ami, Volki, Brandon and Raphael.
ALTER TABLE "User" ADD COLUMN "seesPosition" BOOLEAN NOT NULL DEFAULT false;
UPDATE "User" SET "seesPosition" = true WHERE lower("email") IN ('ami@welodge.net', 'volki@welodge.net', 'brandon@welodge.net', 'raphael@welodge.net');
