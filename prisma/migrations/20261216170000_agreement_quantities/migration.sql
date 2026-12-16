-- What a signed agreement says it covers, checked against the stock sheet, and how a cancellation
-- line counts (doc §7.1, the team 2026-12-16, after the Moxie contract).
CREATE TYPE "CancellationCount" AS ENUM ('UNITS', 'NIGHTS');
ALTER TABLE "Contract" ADD COLUMN "agreedUnits" INTEGER, ADD COLUMN "agreedNights" INTEGER;
ALTER TABLE "ContractCancellation" ADD COLUMN "counts" "CancellationCount", ADD COLUMN "agreedQuantity" INTEGER;
