-- The factsheet becomes editable (doc §3.10): the team's changes in one place, its closing line among them.
ALTER TABLE "Property" ADD COLUMN "factsheetContent" JSONB;
UPDATE "Property" SET "factsheetContent" = jsonb_build_object('closing', "factsheetTagline") WHERE "factsheetTagline" IS NOT NULL;
ALTER TABLE "Property" DROP COLUMN "factsheetTagline";
