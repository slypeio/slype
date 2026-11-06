-- AlterTable
ALTER TABLE "Domain" ADD COLUMN     "failedChecks" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lastCheckedAt" TIMESTAMP(3),
ADD COLUMN     "verifiedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Domain_lastCheckedAt_idx" ON "Domain"("lastCheckedAt");
