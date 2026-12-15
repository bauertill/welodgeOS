-- Payments due within a week or overdue (the owner, 2026-12-15): shown only to Ami, Brandon, Megan and Volki.
ALTER TABLE "User" ADD COLUMN "paymentAlerts" BOOLEAN NOT NULL DEFAULT false;
UPDATE "User" SET "paymentAlerts" = true WHERE lower("email") IN ('ami@welodge.net', 'brandon@welodge.net', 'megan@welodge.net', 'volki@welodge.net');
