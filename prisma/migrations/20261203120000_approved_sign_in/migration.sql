-- People outside We Lodge allowed to sign in (doc §2.5). @welodge.net addresses always may.
CREATE TABLE "ApprovedSignIn" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "note" TEXT,
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApprovedSignIn_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ApprovedSignIn_email_key" ON "ApprovedSignIn"("email");

ALTER TABLE "ApprovedSignIn" ADD CONSTRAINT "ApprovedSignIn_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Nobody already using the system is locked out: anyone outside welodge.net who has signed in
-- before goes on the list, where the Team page shows them and they can be taken off.
INSERT INTO "ApprovedSignIn" ("id", "email", "note", "createdAt")
SELECT 'approved_' || "id", lower("email"), 'Signed in before the list existed (3 Dec 2026)', CURRENT_TIMESTAMP
FROM "User"
WHERE "email" IS NOT NULL AND lower("email") NOT LIKE '%@welodge.net'
ON CONFLICT ("email") DO NOTHING;
