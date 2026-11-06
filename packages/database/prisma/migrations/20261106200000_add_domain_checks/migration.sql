-- AlterTable
ALTER TABLE "Domain" ADD COLUMN     "failedChecks" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lastCheckedAt" TIMESTAMP(3),
ADD COLUMN     "verifiedAt" TIMESTAMP(3);

-- A verified domain has proven ownership, so a takeover must never treat it as an unproven claim.
UPDATE "Domain" SET "verifiedAt" = "updatedAt" WHERE "verificationStatus" = 'verified';

-- CreateIndex
CREATE INDEX "Domain_lastCheckedAt_idx" ON "Domain"("lastCheckedAt");
