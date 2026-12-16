BEGIN;

-- Keep writes out until each existing hash has its owner and its original access.
LOCK TABLE "ApiKey" IN ACCESS EXCLUSIVE MODE;

-- CreateTable
CREATE TABLE "Credential" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT,
    "legacyWorkspaceId" TEXT,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Credential_one_owner" CHECK (num_nonnulls("ownerId", "legacyWorkspaceId") = 1),
    CONSTRAINT "Credential_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceGrant" (
    "credentialId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "domainId" TEXT,
    "scopes" TEXT[],

    CONSTRAINT "WorkspaceGrant_pkey" PRIMARY KEY ("credentialId","workspaceId")
);

-- CreateIndex
CREATE INDEX "Credential_ownerId_idx" ON "Credential"("ownerId");

-- CreateIndex
CREATE INDEX "Credential_legacyWorkspaceId_idx" ON "Credential"("legacyWorkspaceId");

-- CreateIndex
CREATE INDEX "WorkspaceGrant_workspaceId_idx" ON "WorkspaceGrant"("workspaceId");

-- CreateIndex
CREATE INDEX "WorkspaceGrant_domainId_idx" ON "WorkspaceGrant"("domainId");

INSERT INTO "Credential" ("id", "ownerId", "legacyWorkspaceId", "name", "createdAt")
SELECT "id", "createdById", CASE WHEN "createdById" IS NULL THEN "workspaceId" END, "name", "createdAt"
FROM "ApiKey";

INSERT INTO "WorkspaceGrant" ("credentialId", "workspaceId", "domainId", "scopes")
SELECT "id", "workspaceId", "domainId", "scopes" FROM "ApiKey";

ALTER TABLE "ApiKey" DROP COLUMN "createdAt",
DROP COLUMN "createdById",
DROP COLUMN "domainId",
DROP COLUMN "name",
DROP COLUMN "scopes",
DROP COLUMN "workspaceId";

-- AddForeignKey
ALTER TABLE "Credential" ADD CONSTRAINT "Credential_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Credential" ADD CONSTRAINT "Credential_legacyWorkspaceId_fkey" FOREIGN KEY ("legacyWorkspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiKey" ADD CONSTRAINT "ApiKey_id_fkey" FOREIGN KEY ("id") REFERENCES "Credential"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceGrant" ADD CONSTRAINT "WorkspaceGrant_credentialId_fkey" FOREIGN KEY ("credentialId") REFERENCES "Credential"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceGrant" ADD CONSTRAINT "WorkspaceGrant_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceGrant" ADD CONSTRAINT "WorkspaceGrant_domainId_fkey" FOREIGN KEY ("domainId") REFERENCES "Domain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A membership can disappear outside the dashboard. Rejoining must not restore old grants.
CREATE FUNCTION revoke_member_grants() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM "WorkspaceGrant" g USING "Credential" c
    WHERE g."credentialId" = c."id" AND c."ownerId" = OLD."userId"
      AND g."workspaceId" = OLD."workspaceId";
    RETURN OLD;
END;
$$;

CREATE TRIGGER revoke_member_grants AFTER DELETE ON "Membership"
FOR EACH ROW EXECUTE FUNCTION revoke_member_grants();

-- A domain or workspace deletion can remove the last grant through a cascade.
-- Lock first so simultaneous removals see the result of the previous removal.
CREATE FUNCTION delete_empty_credential() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM "Credential" WHERE "id" = OLD."credentialId" FOR UPDATE;
    DELETE FROM "Credential" WHERE "id" = OLD."credentialId"
      AND NOT EXISTS (SELECT 1 FROM "WorkspaceGrant" WHERE "credentialId" = OLD."credentialId");
    RETURN OLD;
END;
$$;

CREATE TRIGGER delete_empty_credential AFTER DELETE ON "WorkspaceGrant"
FOR EACH ROW EXECUTE FUNCTION delete_empty_credential();

COMMIT;
