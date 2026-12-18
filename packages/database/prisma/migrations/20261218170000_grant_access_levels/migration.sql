-- A grant now holds one access level instead of a list of scopes. Any write scope becomes write.
CREATE TYPE "GrantAccess" AS ENUM ('read', 'write');

ALTER TABLE "WorkspaceGrant" ADD COLUMN "access" "GrantAccess" NOT NULL DEFAULT 'read';

UPDATE "WorkspaceGrant" SET "access" = 'write'
WHERE EXISTS (SELECT 1 FROM unnest("scopes") AS scope WHERE scope LIKE '%:write');

ALTER TABLE "WorkspaceGrant" DROP COLUMN "scopes";
