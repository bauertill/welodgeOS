-- Offers with fixed lines in every option, extras for one option, and named options (2026-12-18).
ALTER TABLE "Offer" ADD COLUMN "optionLabels" JSONB;
ALTER TABLE "OfferLine" ADD COLUMN "fixed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "OfferExtra" ADD COLUMN "optionPropertyId" TEXT;
