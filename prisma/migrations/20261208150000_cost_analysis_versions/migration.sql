-- Saved versions of a client's cost analysis (doc §4.14).
CREATE TABLE "CostAnalysisVersion" (
    "id" TEXT NOT NULL,
    "salesRequestId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "note" TEXT,
    "snapshot" JSONB NOT NULL,
    "shareToken" TEXT,
    "sharedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CostAnalysisVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CostAnalysisVersion_shareToken_key" ON "CostAnalysisVersion"("shareToken");
CREATE UNIQUE INDEX "CostAnalysisVersion_salesRequestId_number_key" ON "CostAnalysisVersion"("salesRequestId", "number");

ALTER TABLE "CostAnalysisVersion" ADD CONSTRAINT "CostAnalysisVersion_salesRequestId_fkey" FOREIGN KEY ("salesRequestId") REFERENCES "SalesRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CostAnalysisVersion" ADD CONSTRAINT "CostAnalysisVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
