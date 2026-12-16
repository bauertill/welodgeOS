-- The stock sheet's critical items and warnings in the morning email (doc §2.9): Ami, Megan, Brandon and Alex (the owner, 2026-12-16).
ALTER TABLE "User" ADD COLUMN "stockAlerts" BOOLEAN NOT NULL DEFAULT false;
UPDATE "User" SET "stockAlerts" = true WHERE lower("email") IN ('ami@welodge.net', 'megan@welodge.net', 'brandon@welodge.net', 'alex@welodge.net');
