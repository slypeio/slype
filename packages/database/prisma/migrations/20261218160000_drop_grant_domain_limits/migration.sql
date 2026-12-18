-- A grant now covers every domain in its workspace. A grant limited to one domain is removed,
-- not widened, so no key or app gains access it never had. A credential with no grant left is
-- deleted by the delete_empty_credential trigger.
DELETE FROM "WorkspaceGrant" WHERE "domainId" IS NOT NULL;

ALTER TABLE "WorkspaceGrant" DROP CONSTRAINT "WorkspaceGrant_domainId_fkey";

DROP INDEX "WorkspaceGrant_domainId_idx";

ALTER TABLE "WorkspaceGrant" DROP COLUMN "domainId";
