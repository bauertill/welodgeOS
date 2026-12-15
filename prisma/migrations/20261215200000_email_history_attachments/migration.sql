-- Gmail: how far back a person's mailbox is read the first time, and whether attachments are kept (2026-12-15).
ALTER TABLE "User" ADD COLUMN "emailAttachments" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "emailHistoryDays" INTEGER NOT NULL DEFAULT 30;

ALTER TABLE "ClientEmail" ADD COLUMN "attachmentsKeptAt" TIMESTAMP(3);

CREATE TABLE "EmailAttachment" (
    "id" TEXT NOT NULL,
    "emailId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,

    CONSTRAINT "EmailAttachment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EmailAttachment_fileId_key" ON "EmailAttachment"("fileId");
CREATE INDEX "EmailAttachment_emailId_idx" ON "EmailAttachment"("emailId");

ALTER TABLE "EmailAttachment" ADD CONSTRAINT "EmailAttachment_emailId_fkey" FOREIGN KEY ("emailId") REFERENCES "ClientEmail"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmailAttachment" ADD CONSTRAINT "EmailAttachment_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Louis's mailbox: a year back, with attachments (the owner, 2026-12-15).
UPDATE "User" SET "emailHistoryDays" = 365, "emailAttachments" = true WHERE lower(email) = 'louis@welodge.net';

-- If it is already connected, read it again over the year: emails already kept are skipped.
UPDATE "GmailConnection" SET "coveredAddresses" = '{}'
WHERE "userId" IN (SELECT id FROM "User" WHERE lower(email) = 'louis@welodge.net');
