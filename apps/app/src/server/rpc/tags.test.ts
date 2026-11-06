import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@wend/database/test-database"
import { createTestApp } from "~/server/test-app"

interface TagBody {
  id: string
  name: string
  linkCount?: number
}

describe.skipIf(skipWithoutPostgres)("tags", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>

  beforeAll(async () => {
    testApp = await createTestApp()
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  describe("happy paths", () => {
    it("should create, list, rename and delete a tag with an API key", async () => {
      const owner = await testApp.createOwner()
      const key = await testApp.createKey(owner)
      const path = `/workspaces/${owner.workspaceId}/tags`

      const created = await testApp.rest<TagBody>("POST", path, { key, body: { name: "launch" } })
      const renamed = await testApp.rest<TagBody>("PATCH", `${path}/${created.body.id}`, {
        key,
        body: { name: "spring-launch" },
      })
      const listed = await testApp.rest<TagBody[]>("GET", path, { key })
      const deleted = await testApp.rest("DELETE", `${path}/${created.body.id}`, { key })
      const empty = await testApp.rest<TagBody[]>("GET", path, { key })

      expect(created.status).toBe(201)
      expect(renamed.body.name).toBe("spring-launch")
      expect(listed.body).toMatchObject([{ id: created.body.id, name: "spring-launch" }])
      expect(deleted.status).toBe(204)
      expect(empty.body).toEqual([])
    })

    it("should work for a signed-in member over oRPC", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()

      const { status, body } = await testApp.call(
        "tags/create",
        { workspaceId, name: "launch" },
        cookie,
      )

      expect(status).toBe(200)
      expect(body.name).toBe("launch")
    })
  })

  describe("sad paths", () => {
    it("should answer 409 for a repeated name, on create and on rename", async () => {
      const owner = await testApp.createOwner()
      const key = await testApp.createKey(owner)
      const path = `/workspaces/${owner.workspaceId}/tags`
      await testApp.rest<TagBody>("POST", path, { key, body: { name: "launch" } })
      const other = await testApp.rest<TagBody>("POST", path, { key, body: { name: "press" } })

      const created = await testApp.rest<TagBody>("POST", path, { key, body: { name: "launch" } })
      const renamed = await testApp.rest("PATCH", `${path}/${other.body.id}`, {
        key,
        body: { name: "launch" },
      })

      expect(created.status).toBe(409)
      expect(renamed.status).toBe(409)
    })

    it("should answer 404 when renaming or deleting another workspace's tag", async () => {
      const owner = await testApp.createOwner()
      const key = await testApp.createKey(owner)
      const other = await testApp.createOwner()
      const tag = await testApp.db.tag.create({
        data: { workspaceId: other.workspaceId, name: "private" },
      })
      const path = `/workspaces/${owner.workspaceId}/tags/${tag.id}`

      const renamed = await testApp.rest("PATCH", path, { key, body: { name: "taken" } })
      const deleted = await testApp.rest("DELETE", path, { key })
      const stored = await testApp.db.tag.findUniqueOrThrow({ where: { id: tag.id } })

      expect(renamed.status).toBe(404)
      expect(deleted.status).toBe(404)
      expect(stored.name).toBe("private")
    })

    it("should list only the workspace's tags", async () => {
      const owner = await testApp.createOwner()
      const key = await testApp.createKey(owner)
      const other = await testApp.createOwner()
      await testApp.db.tag.create({ data: { workspaceId: other.workspaceId, name: "private" } })

      const { body } = await testApp.rest<TagBody[]>(
        "GET",
        `/workspaces/${owner.workspaceId}/tags`,
        { key },
      )

      expect(body).toEqual([])
    })

    it("should answer 403 to a key without the scope", async () => {
      const owner = await testApp.createOwner()
      const key = await testApp.createKey(owner, { scopes: ["tags:read"] })
      const path = `/workspaces/${owner.workspaceId}/tags`

      const read = await testApp.rest("GET", path, { key })
      const write = await testApp.rest<TagBody>("POST", path, { key, body: { name: "launch" } })

      expect(read.status).toBe(200)
      expect(write.status).toBe(403)
    })

    it("should answer 403 when a domain-limited key renames or deletes a tag", async () => {
      const owner = await testApp.createOwner()
      const domain = await testApp.createDomain(owner.workspaceId)
      const key = await testApp.createKey(owner, { domainId: domain.id })
      const path = `/workspaces/${owner.workspaceId}/tags`
      const { body: tag } = await testApp.rest<TagBody>("POST", path, {
        key,
        body: { name: "launch" },
      })

      const renamed = await testApp.rest("PATCH", `${path}/${tag.id}`, {
        key,
        body: { name: "renamed" },
      })
      const deleted = await testApp.rest("DELETE", `${path}/${tag.id}`, { key })

      expect(renamed.status).toBe(403)
      expect(deleted.status).toBe(403)
    })
  })

  describe("edge cases", () => {
    it("should count a tag's links, and only a limited key's domain for that key", async () => {
      const owner = await testApp.createOwner()
      const first = await testApp.createDomain(owner.workspaceId)
      const second = await testApp.createDomain(owner.workspaceId)
      const key = await testApp.createKey(owner)
      const limitedKey = await testApp.createKey(owner, { domainId: first.id })
      const path = `/workspaces/${owner.workspaceId}`
      const { body: tag } = await testApp.rest<TagBody>("POST", `${path}/tags`, {
        key,
        body: { name: "launch" },
      })

      for (const domain of [first, second]) {
        await testApp.rest("POST", `${path}/links`, {
          key,
          body: { domainId: domain.id, destination: "https://acme.com", tagIds: [tag.id] },
        })
      }

      const all = await testApp.rest<TagBody[]>("GET", `${path}/tags`, { key })
      const limited = await testApp.rest<TagBody[]>("GET", `${path}/tags`, { key: limitedKey })

      expect(all.body[0]?.linkCount).toBe(2)
      expect(limited.body[0]?.linkCount).toBe(1)
    })

    it("should remove a deleted tag from its links and keep the links", async () => {
      const owner = await testApp.createOwner()
      const domain = await testApp.createDomain(owner.workspaceId)
      const key = await testApp.createKey(owner)
      const path = `/workspaces/${owner.workspaceId}`
      const { body: tag } = await testApp.rest<TagBody>("POST", `${path}/tags`, {
        key,
        body: { name: "launch" },
      })
      const { body: link } = await testApp.rest<TagBody>("POST", `${path}/links`, {
        key,
        body: {
          domainId: domain.id,
          destination: "https://acme.com/pricing",
          tagIds: [tag.id],
        },
      })

      await testApp.rest("DELETE", `${path}/tags/${tag.id}`, { key })
      const { status, body } = await testApp.rest("GET", `${path}/links/${link.id}`, { key })

      expect(status).toBe(200)
      expect(body.tags).toEqual([])
    })
  })
})
