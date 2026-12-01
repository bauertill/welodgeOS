-- An offer may allow no cancellation at all (the owner, 2026-12-01).
ALTER TABLE "Offer" ADD COLUMN "noCancellation" BOOLEAN NOT NULL DEFAULT false;
