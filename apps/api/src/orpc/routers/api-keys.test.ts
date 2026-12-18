import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { tryCatch } from "@underpin/utils"
import { hashApiKey } from "../../lib/api-keys"
import { createTestApp } from "../../test-app"
import { addWorkspaceGrant } from "../grants"

describe.skipIf(skipWithoutPostgres)("API keys", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>

  beforeAll(async () => {
    testApp = await createTestApp()
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  async function addUser(workspaceId: string, role: "admin" | "member") {
    const email = `${crypto.randomUUID()}@acme.com`
    const { cookie } = await testApp.signUp(email)
    const { id: userId } = await testApp.db.user.findUniqueOrThrow({ where: { email } })

    await testApp.db.membership.create({ data: { workspaceId, userId, role } })

    return cookie
  }

  async function getKeyId(key: string) {
    const { id } = await testApp.db.apiKey.findUniqueOrThrow({
      where: { hashedKey: hashApiKey(key) },
      select: { id: true },
    })

    return id
  }

  describe("happy paths", () => {
    it("should store the hash and short prefix without the full key", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()

      const { status, body } = await testApp.call<{ id: string; key: string }>(
        "apiKeys/create",
        {
          name: "Deploy script",
          grants: [{ workspaceId, scopes: ["links:read"], domainId: null }],
        },
        cookie,
      )
      const stored = await testApp.db.apiKey.findUniqueOrThrow({ where: { id: body.id } })

      expect(status).toBe(200)
      expect(body.key).toStartWith("slype_")
      expect(body).not.toContainKey("hashedKey")
      expect(stored.prefix).toBe(body.key.slice(0, 12))
      expect(stored.lastUsedAt).toBeNull()
      expect(stored.hashedKey).toBe(hashApiKey(body.key))
      expect(JSON.stringify(stored)).not.toContain(body.key)
    })

    it("should record successful use for the owner without changing the edit version", async () => {
      const owner = await testApp.createOwner()
      const key = await testApp.createKey(owner, { scopes: ["links:read"] })
      const workspace = { workspaceId: owner.workspaceId }
      const path = `/workspaces/${owner.workspaceId}`

      async function getPersonalKey() {
        const { body } = await testApp.call<
          { version: string; lastUsedAt: string | null; prefix: string }[]
        >("apiKeys/personal", undefined, owner.cookie)
        const [personal] = body
        if (!personal) {
          throw new Error("Missing personal key")
        }
        return personal
      }

      async function requestAndReadKey(url: string, expectedStatus: number) {
        expect((await testApp.rest("GET", url, { key })).status).toBe(expectedStatus)
        await testApp.settleBackgroundTasks()
        return getPersonalKey()
      }

      const unused = await getPersonalKey()
      expect(unused).toMatchObject({ prefix: key.slice(0, 12), lastUsedAt: null })
      expect(await requestAndReadKey(`${path}/stats`, 403)).toEqual(unused)

      const firstRequest = Date.now()
      const used = await requestAndReadKey(`${path}/links`, 200)
      expect(Date.parse(used.lastUsedAt ?? "")).toBeGreaterThanOrEqual(firstRequest)
      expect(used.version).toBe(unused.version)
      expect(await requestAndReadKey("/workspaces", 200)).toEqual(used)

      await testApp.db.apiKey.update({
        where: { hashedKey: hashApiKey(key) },
        data: { lastUsedAt: new Date("2020-01-01T00:00:00Z") },
      })
      const laterRequest = Date.now()
      const refreshed = await requestAndReadKey("/workspaces", 200)
      expect(Date.parse(refreshed.lastUsedAt ?? "")).toBeGreaterThanOrEqual(laterRequest)

      const { body } = await testApp.call<unknown[]>("apiKeys/list", workspace, owner.cookie)
      expect(body).toMatchObject([{ prefix: key.slice(0, 12) }])
      expect(body[0]).not.toContainKey("lastUsedAt")
      expect(body[0]).not.toContainKey("apiKey")
    })

    it("should list keys without their hashes", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      await testApp.createKey({ cookie, workspaceId }, { scopes: ["tags:read"] })

      const { body } = await testApp.call<Record<string, unknown>[]>(
        "apiKeys/list",
        { workspaceId },
        cookie,
      )

      expect(body).toMatchObject([{ name: "Deploy script", scopes: ["tags:read"], domainId: null }])
      expect(body[0]).not.toContainKey("hashedKey")
      expect(body[0]).not.toContainKey("key")
    })

    it("should let a key limited to the workspace's own domain be created", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const domain = await testApp.createDomain(workspaceId)

      const { status, body } = await testApp.call(
        "apiKeys/create",
        { name: "Blog", grants: [{ workspaceId, scopes: ["links:read"], domainId: domain.id }] },
        cookie,
      )

      expect(status).toBe(200)
      expect(body.domainId).toBe(domain.id)
    })

    it("should answer 401 for a key after it is revoked", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const key = await testApp.createKey({ cookie, workspaceId })
      const path = `/workspaces/${workspaceId}/links`
      const apiKeyId = await getKeyId(key)

      const before = await testApp.rest("GET", path, { key })
      const revoked = await testApp.call("apiKeys/revoke", { workspaceId, apiKeyId }, cookie)
      const after = await testApp.rest("GET", path, { key })

      expect(before.status).toBe(200)
      expect(revoked.status).toBe(200)
      expect(after.status).toBe(401)
    })
  })

  describe("workspace grants", () => {
    async function createWorkspacePair() {
      const first = await testApp.createOwner()
      const second = await testApp.createOwner()
      const { userId } = await testApp.db.membership.findFirstOrThrow({
        where: { workspaceId: first.workspaceId },
      })
      const key = await testApp.createKey(first, { scopes: ["links:read"] })
      const credentialId = await getKeyId(key)
      const workspaceId = second.workspaceId
      await testApp.db.membership.create({ data: { userId, workspaceId, role: "admin" } })
      const domain = await testApp.createDomain(workspaceId)

      function grant(actorId = userId) {
        return testApp.db.$transaction(transaction =>
          addWorkspaceGrant(transaction, {
            credentialId,
            userId: actorId,
            workspaceId,
            domainId: domain.id,
            scopes: ["tags:read"],
          }),
        )
      }

      async function readStatus(workspace: typeof first, resource: "links" | "tags") {
        const path = `/workspaces/${workspace.workspaceId}/${resource}`
        const { status } = await testApp.rest("GET", path, { key })

        return status
      }

      function revoke({ workspaceId, cookie }: typeof first) {
        return testApp.call("apiKeys/revoke", { workspaceId, apiKeyId: credentialId }, cookie)
      }

      return { first, second, userId, credentialId, domain, grant, readStatus, revoke }
    }

    it("should use only the selected workspace's scopes", async () => {
      const { first, second, grant, readStatus } = await createWorkspacePair()
      expect(await readStatus(second, "tags")).toBe(403)

      await grant()

      expect(await readStatus(first, "links")).toBe(200)
      expect(await readStatus(first, "tags")).toBe(403)
      expect(await readStatus(second, "tags")).toBe(200)
      expect(await readStatus(second, "links")).toBe(403)
    })

    it("should list and count only keys granted to the selected workspace", async () => {
      const { first, second, userId, credentialId, domain, grant } = await createWorkspacePair()
      await testApp.createKey(first)
      await grant()

      const { workspaceId, cookie } = second
      const listed = await testApp.call("apiKeys/list", { workspaceId }, cookie)
      const members = await testApp.call("members/list", { workspaceId }, cookie)

      expect(listed.body).toMatchObject([
        { id: credentialId, scopes: ["tags:read"], domainId: domain.id },
      ])
      expect(members.body).toContainEqual(expect.objectContaining({ userId, apiKeyCount: 1 }))
    })

    it("should refuse another admin's credential and a second grant for the same workspace", async () => {
      const { second, grant } = await createWorkspacePair()
      const { userId } = await testApp.db.membership.findFirstOrThrow({
        where: { workspaceId: second.workspaceId, role: "owner" },
      })

      expect((await tryCatch(grant(userId))).error).toMatchObject({ code: "P2025" })
      await grant()
      expect((await tryCatch(grant())).error).toMatchObject({ code: "P2002" })
    })

    it("should revoke one grant and delete the key with the last grant", async () => {
      const { first, second, credentialId, grant, readStatus, revoke } = await createWorkspacePair()
      await grant()

      expect((await revoke(second)).status).toBe(200)
      expect(await readStatus(second, "tags")).toBe(403)
      expect(await readStatus(first, "links")).toBe(200)

      expect((await revoke(first)).status).toBe(200)
      expect(await testApp.db.credential.findUnique({ where: { id: credentialId } })).toBeNull()
      expect(await readStatus(first, "links")).toBe(401)
    })

    it("should delete the credential when two workspaces revoke it together", async () => {
      const { first, second, credentialId, grant, revoke } = await createWorkspacePair()
      await grant()
      const results = await Promise.all([revoke(first), revoke(second)])

      expect(results.map(result => result.status)).toEqual([200, 200])
      expect(await testApp.db.credential.findUnique({ where: { id: credentialId } })).toBeNull()
    })

    it("should keep other grants when a restricted domain is deleted", async () => {
      const { first, second, domain, grant, readStatus } = await createWorkspacePair()
      await grant()
      await testApp.db.domain.delete({ where: { id: domain.id } })

      expect(await readStatus(second, "tags")).toBe(403)
      expect(await readStatus(first, "links")).toBe(200)
    })

    it("should keep other grants when a workspace is deleted", async () => {
      const { first, second, grant, readStatus } = await createWorkspacePair()
      await grant()
      await testApp.db.workspace.delete({ where: { id: first.workspaceId } })

      expect(await readStatus(second, "tags")).toBe(200)
    })

    it("should not restore a grant when a member rejoins", async () => {
      const { first, second, userId, grant, readStatus } = await createWorkspacePair()
      await grant()
      const { workspaceId, cookie } = second
      const removed = await testApp.call("members/remove", { workspaceId, userId }, cookie)
      expect(removed.status).toBe(200)
      await testApp.db.membership.create({ data: { userId, workspaceId, role: "member" } })

      expect(await readStatus(second, "tags")).toBe(403)
      expect(await readStatus(first, "links")).toBe(200)
      expect((await tryCatch(grant())).error).toMatchObject({ code: "FORBIDDEN" })
    })
  })

  describe("sad paths", () => {
    it("should answer 403 to a member and allow an admin", async () => {
      const { workspaceId } = await testApp.createOwner()
      const input = {
        name: "Deploy script",
        grants: [{ workspaceId, scopes: ["links:read"], domainId: null }],
      }

      const member = await testApp.call(
        "apiKeys/create",
        input,
        await addUser(workspaceId, "member"),
      )
      const admin = await testApp.call("apiKeys/create", input, await addUser(workspaceId, "admin"))

      expect(member.status).toBe(403)
      expect(admin.status).toBe(200)
    })

    it("should answer 403 when the domain limit names another workspace's domain", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const other = await testApp.createOwner()
      const domain = await testApp.createDomain(other.workspaceId)

      const { status } = await testApp.call(
        "apiKeys/create",
        { name: "Stolen", grants: [{ workspaceId, scopes: ["links:read"], domainId: domain.id }] },
        cookie,
      )

      expect(status).toBe(403)
      expect(await testApp.db.workspaceGrant.count({ where: { workspaceId } })).toBe(0)
    })

    it("should answer 403 when the domain limit names a shared domain", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const domain = await testApp.createDomain(null, true)

      const { status } = await testApp.call(
        "apiKeys/create",
        { name: "Shared", grants: [{ workspaceId, scopes: ["links:read"], domainId: domain.id }] },
        cookie,
      )

      expect(status).toBe(403)
    })

    it("should answer 404 when revoking another workspace's key", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const other = await testApp.createOwner()
      const key = await testApp.createKey(other)
      const apiKeyId = await getKeyId(key)

      const { status } = await testApp.call("apiKeys/revoke", { workspaceId, apiKeyId }, cookie)

      expect(status).toBe(404)
      expect(await testApp.db.apiKey.count({ where: { id: apiKeyId } })).toBe(1)
    })

    it("should reject an unknown scope and an empty scope list", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const input = { workspaceId, name: "Deploy script" }

      const unknown = await testApp.call("apiKeys/create", { ...input, scopes: ["admin"] }, cookie)
      const empty = await testApp.call("apiKeys/create", { ...input, scopes: [] }, cookie)

      expect(unknown.status).toBe(400)
      expect(empty.status).toBe(400)
    })

    it("should not let an API key manage API keys", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const key = await testApp.createKey({ cookie, workspaceId })

      const response = await testApp.app.request("/api/rpc/apiKeys/create", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": "orpc",
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          json: {
            name: "Wider",
            grants: [{ workspaceId, scopes: ["links:write"], domainId: null }],
          },
          meta: [],
        }),
      })

      expect(response.status).toBe(401)
    })
  })

  describe("edge cases", () => {
    it("should store repeated scopes once", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()

      const { body } = await testApp.call(
        "apiKeys/create",
        {
          name: "Deploy script",
          grants: [{ workspaceId, scopes: ["links:read", "links:read"], domainId: null }],
        },
        cookie,
      )

      expect(body.scopes).toEqual(["links:read"])
    })

    it("should remove a domain's keys when the domain is deleted", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const domain = await testApp.createDomain(workspaceId)
      const key = await testApp.createKey({ cookie, workspaceId }, { domainId: domain.id })

      await testApp.db.domain.delete({ where: { id: domain.id } })
      const { status } = await testApp.rest("GET", `/workspaces/${workspaceId}/links`, { key })

      expect(status).toBe(401)
    })
  })
})
