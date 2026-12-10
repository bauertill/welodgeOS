-- CreateEnum
CREATE TYPE "ServicePayment" AS ENUM ('THROUGH_US', 'DIRECT');

-- CreateEnum
CREATE TYPE "ServiceStatus" AS ENUM ('DRAFT', 'PROPOSED', 'ACCEPTED', 'DECLINED');

-- CreateTable
CREATE TABLE "ClientService" (
    "id" TEXT NOT NULL,
    "salesRequestId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "payment" "ServicePayment" NOT NULL DEFAULT 'THROUGH_US',
    "status" "ServiceStatus" NOT NULL DEFAULT 'DRAFT',
    "contractorId" TEXT,
    "propertyId" TEXT,
    "supplierName" TEXT,
    "quoteId" TEXT,
    "currency" TEXT NOT NULL,
    "description" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientService_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientServiceLine" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "unit" TEXT,
    "quantity" INTEGER NOT NULL,
    "costCents" INTEGER NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ClientServiceLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientService_salesRequestId_idx" ON "ClientService"("salesRequestId");

-- CreateIndex
CREATE INDEX "ClientServiceLine_serviceId_idx" ON "ClientServiceLine"("serviceId");

-- AddForeignKey
ALTER TABLE "ClientService" ADD CONSTRAINT "ClientService_salesRequestId_fkey" FOREIGN KEY ("salesRequestId") REFERENCES "SalesRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClientService" ADD CONSTRAINT "ClientService_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "Contractor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ClientService" ADD CONSTRAINT "ClientService_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ClientService" ADD CONSTRAINT "ClientService_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "ContractorQuote"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ClientService" ADD CONSTRAINT "ClientService_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientServiceLine" ADD CONSTRAINT "ClientServiceLine_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "ClientService"("id") ON DELETE CASCADE ON UPDATE CASCADE;
