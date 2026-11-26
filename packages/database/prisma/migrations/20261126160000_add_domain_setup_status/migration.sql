-- AlterTable
ALTER TABLE "Domain" ADD COLUMN     "setupDetail" TEXT,
ADD COLUMN     "setupFailures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "setupStatus" "DomainVerificationStatus";
