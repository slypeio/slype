-- CreateTable
CREATE TABLE "CreateReceipt" (
    "credentialId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "rowId" TEXT NOT NULL,
    "response" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreateReceipt_pkey" PRIMARY KEY ("credentialId","workspaceId","keyHash")
);

-- CreateIndex
CREATE INDEX "CreateReceipt_expiresAt_idx" ON "CreateReceipt"("expiresAt");

-- AddForeignKey
ALTER TABLE "CreateReceipt" ADD CONSTRAINT "CreateReceipt_credentialId_workspaceId_fkey" FOREIGN KEY ("credentialId", "workspaceId") REFERENCES "WorkspaceGrant"("credentialId", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;
