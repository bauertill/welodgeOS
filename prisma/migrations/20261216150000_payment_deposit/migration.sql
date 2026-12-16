-- A payment outside the contract's total — a security or tax deposit (doc §7.1, 2026-12-16).
ALTER TABLE "ContractPayment" ADD COLUMN "deposit" BOOLEAN NOT NULL DEFAULT false;
