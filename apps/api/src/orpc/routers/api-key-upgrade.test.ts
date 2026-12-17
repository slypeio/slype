import { describe, expect, it } from "bun:test"
import { randomBytes } from "node:crypto"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { createTestApp } from "../../test-app"

// Keep the old format independent of the current issuer so an incompatible change fails this test.
function createPreUpgradeKey() {
  const key = `slype_${randomBytes(32).toString("base64url")}`
  const hashedKey = new Bun.CryptoHasher("sha256").update(key).digest("hex")

  return { id: crypto.randomUUID(), key, hashedKey }
}

describe.skipIf(skipWithoutPostgres)("API key upgrade", () => {
  it("should preserve existing keys, including one without a recorded creator", async () => {
    const workspaceId = crypto.randomUUID()
    const ownerId = crypto.randomUUID()
    const domainId = crypto.randomUUID()
    const createdAt = new Date("2026-11-07T10:30:00Z")
    const personal = createPreUpgradeKey()
    const legacy = createPreUpgradeKey()

    const app = await createTestApp({
      migrationFixture: {
        before: "20261216163003_workspace_grants",
        async seed(sql) {
          await sql`INSERT INTO "User" (id, name, email, "updatedAt")
            VALUES (${ownerId}, 'Ada', 'ada@example.com', now())`
          await sql`INSERT INTO "Workspace" (id, name, slug, "updatedAt")
            VALUES (${workspaceId}, 'Acme', 'acme', now())`
          await sql`INSERT INTO "Membership" (id, "userId", "workspaceId", role)
            VALUES (${crypto.randomUUID()}, ${ownerId}, ${workspaceId}, 'member')`
          await sql`INSERT INTO "Domain" (id, hostname, "workspaceId", "updatedAt")
            VALUES (${domainId}, 'go.example.com', ${workspaceId}, now())`
          await sql`INSERT INTO "ApiKey"
            (id, "workspaceId", "domainId", "createdById", name, "hashedKey", scopes, "createdAt")
            VALUES
              (${personal.id}, ${workspaceId}, ${domainId}, ${ownerId}, 'Reports',
               ${personal.hashedKey}, ARRAY['links:read'], ${createdAt}),
              (${legacy.id}, ${workspaceId}, NULL, NULL, 'Old script',
               ${legacy.hashedKey}, ARRAY['tags:read'], ${createdAt})`
        },
      },
    })

    try {
      const credentials = await app.db.credential.findMany({
        include: { grants: true, apiKey: true },
        orderBy: { name: "asc" },
      })
      expect(credentials).toMatchObject([
        {
          id: legacy.id,
          name: "Old script",
          ownerId: null,
          legacyWorkspaceId: workspaceId,
          createdAt,
          apiKey: { hashedKey: legacy.hashedKey, prefix: null, lastUsedAt: null },
          grants: [{ workspaceId, domainId: null, scopes: ["tags:read"] }],
        },
        {
          id: personal.id,
          name: "Reports",
          ownerId,
          legacyWorkspaceId: null,
          createdAt,
          apiKey: { hashedKey: personal.hashedKey },
          grants: [{ workspaceId, domainId, scopes: ["links:read"] }],
        },
      ])

      const path = `/workspaces/${workspaceId}`
      expect((await app.rest<unknown[]>("GET", "/workspaces", legacy)).body).toEqual([
        { id: workspaceId, name: "Acme", scopes: ["tags:read"], domainId: null },
      ])
      expect((await app.rest<unknown[]>("GET", "/workspaces", personal)).body).toEqual([
        { id: workspaceId, name: "Acme", scopes: ["links:read"], domainId },
      ])
      expect((await app.rest("GET", `${path}/stats`, personal)).status).toBe(403)
      expect((await app.rest("GET", `${path}/domains`, legacy)).status).toBe(403)
      const other = await app.createDomain(workspaceId)
      expect((await app.rest("GET", `${path}/links`, personal)).status).toBe(200)
      expect((await app.rest("GET", `${path}/links?domainId=${other.id}`, personal)).status).toBe(
        403,
      )
      expect((await app.rest("GET", `${path}/tags`, legacy)).status).toBe(200)
      expect((await app.rest("GET", `${path}/links`, legacy)).status).toBe(403)

      await app.settleBackgroundTasks()
      const upgraded = await app.db.apiKey.findUniqueOrThrow({ where: { id: legacy.id } })
      expect(upgraded.prefix).toBe(legacy.key.slice(0, 12))
      expect(upgraded.lastUsedAt).toBeInstanceOf(Date)

      await app.db.user.delete({ where: { id: ownerId } })
      expect((await app.rest("GET", `${path}/links`, personal)).status).toBe(401)
      expect((await app.rest("GET", `${path}/tags`, legacy)).status).toBe(200)
      await app.db.workspaceGrant.update({
        where: { credentialId_workspaceId: { credentialId: legacy.id, workspaceId } },
        data: { scopes: ["tags:write"] },
      })
      function createTag() {
        return app.app.request(`/api/v1${path}/tags`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${legacy.key}`,
            "content-type": "application/json",
            "idempotency-key": "upgrade",
          },
          body: JSON.stringify({ name: "Launch" }),
        })
      }
      const created = await createTag()
      const replay = await createTag()
      expect([created.status, replay.status]).toEqual([201, 201])
      expect(replay.headers.get("Idempotent-Replayed")).toBe("true")
      expect(await replay.json()).toEqual(await created.json())
      expect(await app.db.tag.count()).toBe(1)
      expect(await app.db.createReceipt.count()).toBe(1)

      await app.db.workspace.delete({ where: { id: workspaceId } })
      expect(await app.db.credential.count()).toBe(0)
      expect(await app.db.createReceipt.count()).toBe(0)
    } finally {
      await app.drop()
    }
  }, 60_000)
})
