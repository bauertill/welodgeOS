-- A property's factsheet for guests (doc §3.10): its link, when it was made, the event whose places it shows, and its closing line.
-- AlterTable
ALTER TABLE "Property" ADD COLUMN     "factsheetEventId" TEXT,
ADD COLUMN     "factsheetMadeAt" TIMESTAMP(3),
ADD COLUMN     "factsheetTagline" TEXT,
ADD COLUMN     "factsheetToken" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Property_factsheetToken_key" ON "Property"("factsheetToken");

-- AddForeignKey
ALTER TABLE "Property" ADD CONSTRAINT "Property_factsheetEventId_fkey" FOREIGN KEY ("factsheetEventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE;

