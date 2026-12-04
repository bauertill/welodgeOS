-- Where a client wants invoices sent (the owner, 2026-12-04), on the client and each sales request's contracting details.
-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "invoiceInstructions" TEXT;

-- AlterTable
ALTER TABLE "SalesRequest" ADD COLUMN     "invoiceInstructions" TEXT;

