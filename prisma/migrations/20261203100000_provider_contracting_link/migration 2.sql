-- The provider's own contracting-details form (doc §3.9, the owner 2026-12-03).
ALTER TABLE "Provider" ADD COLUMN "contractingToken" TEXT,
ADD COLUMN "contractingLinkMadeAt" TIMESTAMP(3),
ADD COLUMN "contractingLinkMadeById" TEXT,
ADD COLUMN "contractingSubmittedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "Provider_contractingToken_key" ON "Provider"("contractingToken");

ALTER TABLE "Provider" ADD CONSTRAINT "Provider_contractingLinkMadeById_fkey" FOREIGN KEY ("contractingLinkMadeById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
