-- DropForeignKey
ALTER TABLE "Credential" DROP CONSTRAINT "Credential_legacyWorkspaceId_fkey";

-- DropIndex
DROP INDEX "Credential_legacyWorkspaceId_idx";

-- AlterTable
ALTER TABLE "Credential" DROP CONSTRAINT "Credential_one_owner",
DROP COLUMN "legacyWorkspaceId",
ALTER COLUMN "ownerId" SET NOT NULL;
