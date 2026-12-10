ALTER TABLE "SalesRequest" ADD COLUMN "servicesShareToken" TEXT;
CREATE UNIQUE INDEX "SalesRequest_servicesShareToken_key" ON "SalesRequest"("servicesShareToken");
