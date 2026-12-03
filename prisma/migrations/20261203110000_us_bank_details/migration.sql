-- US bank details beside IBAN and BIC (the owner, 2026-12-03).
ALTER TABLE "Property" ADD COLUMN "bankName" TEXT,
ADD COLUMN "accountHolder" TEXT,
ADD COLUMN "accountNumber" TEXT,
ADD COLUMN "routingNumber" TEXT;

ALTER TABLE "Provider" ADD COLUMN "bankName" TEXT,
ADD COLUMN "accountHolder" TEXT,
ADD COLUMN "accountNumber" TEXT,
ADD COLUMN "routingNumber" TEXT;

ALTER TABLE "Contractor" ADD COLUMN "bankName" TEXT,
ADD COLUMN "accountHolder" TEXT,
ADD COLUMN "accountNumber" TEXT,
ADD COLUMN "routingNumber" TEXT;
