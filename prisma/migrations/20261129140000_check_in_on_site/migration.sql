-- AlterTable
ALTER TABLE "RoomingStay" ADD COLUMN     "checkedInAt" TIMESTAMP(3),
ADD COLUMN     "checkedInById" TEXT,
ADD COLUMN     "keyHandedOver" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "passports" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "SalesRequest" ALTER COLUMN "roomingFields" SET DEFAULT ARRAY['email']::TEXT[];


-- Every client's rooming list asks for each guest's email from now on (doc §6.11, 2026-11-29).
UPDATE "SalesRequest" SET "roomingFields" = array_append("roomingFields", 'email') WHERE NOT ('email' = ANY("roomingFields"));
