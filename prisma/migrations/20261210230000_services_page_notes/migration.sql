ALTER TABLE "SalesRequest" ADD COLUMN "servicesIntroTitle" TEXT;
ALTER TABLE "SalesRequest" ADD COLUMN "servicesIntro" TEXT;
ALTER TABLE "SalesRequest" ADD COLUMN "servicesNotes" JSONB;
ALTER TABLE "SalesRequest" ADD COLUMN "servicesHideTotal" BOOLEAN NOT NULL DEFAULT false;
