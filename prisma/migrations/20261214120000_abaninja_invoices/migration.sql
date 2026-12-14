-- Client invoices made in AbaNinja from OS (doc §7.2).
ALTER TABLE "Event" ADD COLUMN "invoiceCode" TEXT, ADD COLUMN "abaninjaProductCode" TEXT;
ALTER TABLE "Client" ADD COLUMN "abaninjaCompanyUuid" TEXT, ADD COLUMN "abaninjaAddressUuid" TEXT, ADD COLUMN "abaninjaCustomerNumber" TEXT, ADD COLUMN "abaninjaName" TEXT;
ALTER TABLE "ContractPayment" ADD COLUMN "invoiceNumber" TEXT, ADD COLUMN "abaninjaInvoiceUuid" TEXT, ADD COLUMN "invoicedOn" DATE, ADD COLUMN "invoiceDueOn" DATE;
-- LA28 is invoiced as SOL28 on product D0008 (the owner, 2026-12-14).
UPDATE "Event" SET "invoiceCode" = 'SOL28', "abaninjaProductCode" = 'D0008' WHERE "name" = 'LA28';
