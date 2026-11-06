-- DropIndex
DROP INDEX "Click_domainId_clickedAt_idx";

-- DropIndex
DROP INDEX "Click_linkId_clickedAt_idx";

-- CreateIndex
CREATE INDEX "Click_linkId_isBot_clickedAt_idx" ON "Click"("linkId", "isBot", "clickedAt");

-- CreateIndex
CREATE INDEX "Click_domainId_isBot_clickedAt_idx" ON "Click"("domainId", "isBot", "clickedAt");
