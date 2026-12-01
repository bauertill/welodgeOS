-- A property's photos for clients can be uploaded to the site's file store (doc §3.10, Media).
ALTER TABLE "PropertyPhoto" ADD COLUMN "pathname" TEXT;
CREATE UNIQUE INDEX "PropertyPhoto_pathname_key" ON "PropertyPhoto"("pathname");
