-- Charges on an offer besides its rooms: parking, a meeting room (the owner, 2026-12-01).
CREATE TABLE "OfferExtra" (
    "id" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "forWhat" TEXT,
    "quantity" INTEGER NOT NULL,
    "per" "ChargedPer" NOT NULL DEFAULT 'NIGHT',
    "fromDate" DATE NOT NULL,
    "untilDate" DATE NOT NULL,
    "rateCents" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "OfferExtra_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OfferExtra_offerId_idx" ON "OfferExtra"("offerId");

ALTER TABLE "OfferExtra" ADD CONSTRAINT "OfferExtra_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "Offer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
