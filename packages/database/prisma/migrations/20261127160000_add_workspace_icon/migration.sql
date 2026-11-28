-- CreateTable
CREATE TABLE "WorkspaceIcon" (
    "workspaceId" TEXT NOT NULL,
    "body" BYTEA NOT NULL,
    "contentType" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceIcon_pkey" PRIMARY KEY ("workspaceId")
);

-- AddForeignKey
ALTER TABLE "WorkspaceIcon" ADD CONSTRAINT "WorkspaceIcon_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
