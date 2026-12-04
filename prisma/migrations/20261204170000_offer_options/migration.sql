-- An offer of options: the client chooses one property (doc §4.11, 2026-12-04).
ALTER TABLE "Offer" ADD COLUMN "options" BOOLEAN NOT NULL DEFAULT false;
