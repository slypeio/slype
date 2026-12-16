import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { createJobs } from "../jobs/registry"
import { createTestApp } from "../test-app"

const destination = "https://example.com/first"

describe.skipIf(skipWithoutPostgres)("retrying creates", () => {
  let app: Awaited<ReturnType<typeof createTestApp>>

  beforeAll(async () => {
    app = await createTestApp()
  }, 60_000)

  afterAll(async () => {
    await app?.drop()
  })

  async function setup() {
    const owner = await app.createOwner()
    const { workspaceId } = owner
    const { id: domainId } = await app.createDomain(workspaceId)
    const key = await app.createKey(owner, { scopes: ["links:write", "tags:write"] })
    return { owner, workspaceId, key, domainId }
  }

  async function post(
    { workspaceId, key }: { workspaceId: string; key: string },
    resource: "links" | "tags",
    body: object,
    retryKey?: string,
    mcp = false,
  ) {
    const headers = new Headers({
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    })
    if (retryKey !== undefined) {
      headers.set("Idempotency-Key", retryKey)
    }
    const response = await app.app.request(
      `/api/v1/workspaces/${workspaceId}/${resource}`,
      { method: "POST", headers, body: JSON.stringify(body) },
      { mcp },
    )
    return {
      status: response.status,
      replayed: response.headers.get("Idempotent-Replayed"),
      body: (await response.json()) as { id: string },
    }
  }

  it("commits one generated slug, sync row and event and replays the original response", async () => {
    const who = await setup()
    const { workspaceId, domainId } = who
    const body = { domainId, destination }
    const [first, second] = await Promise.all([
      post(who, "links", body, "launch"),
      post(who, "links", { destination, domainId, notes: null, tagIds: [] }, "launch"),
    ])
    expect([first.status, second.status]).toEqual([201, 201])
    expect([first.replayed, second.replayed]).toEqual(expect.arrayContaining([null, "true"]))
    expect(first.body).toEqual(second.body)
    expect(await app.db.link.count({ where: { workspaceId } })).toBe(1)
    const domain = await app.db.domain.findUniqueOrThrow({ where: { id: domainId } })
    expect(await app.db.outbox.count({ where: { hostname: domain.hostname } })).toBe(1)
    expect(
      app.tracked
        .getEvents("link_created")
        .filter(event => event.properties.workspaceId === workspaceId),
    ).toHaveLength(1)

    const where = { id: first.body.id }
    await app.db.link.update({ where, data: { notes: "Private edit" } })
    expect((await post(who, "links", body, "launch")).body).toEqual(first.body)
    expect((await post(who, "links", { ...body, notes: "Changed" }, "launch")).status).toBe(409)
    expect((await post(who, "tags", { name: "launch" }, "launch")).status).toBe(409)

    await app.db.link.delete({ where })
    expect((await post(who, "links", body, "launch")).status).toBe(409)
    const replacements = await Promise.all(
      [1, 2].map(() => post(who, "links", body, "launch", true)),
    )
    expect(replacements.map(result => result.status)).toEqual([201, 201])
    expect(replacements[0]?.body).toEqual(replacements[1]?.body)
    expect(replacements[0]?.body.id).not.toBe(first.body.id)
    expect(await app.db.link.count({ where: { workspaceId } })).toBe(1)
  })

  it("replays one tag and recreates a deleted tag only for internal calls", async () => {
    const who = await setup()
    const body = { name: "Reports" }
    function create(mcp = false) {
      return post(who, "tags", body, "mcp:reports", mcp)
    }
    const [first, second] = await Promise.all([create(), create()])
    expect([first.status, second.status]).toEqual([201, 201])
    expect(first.body.id).toBe(second.body.id)
    expect((await post(who, "tags", { name: " Reports " }, "mcp:reports")).body).toEqual(first.body)
    await app.db.tag.delete({ where: { id: first.body.id } })
    expect((await create()).status).toBe(409)
    const [one, two] = await Promise.all([create(true), create(true)])
    expect([one.status, two.status]).toEqual([201, 201])
    expect(one.body.id).not.toBe(first.body.id)
    expect(one.body).toEqual(two.body)
    expect(await app.db.tag.count({ where: { workspaceId: who.workspaceId } })).toBe(1)
  })

  it("leaves a failed key free and ignores requests without the header", async () => {
    const who = await setup()
    const body = { domainId: who.domainId, destination }
    for (const key of ["", "x".repeat(256)]) {
      expect((await post(who, "links", body, key)).status).toBe(400)
    }

    const failed = await post(who, "links", { ...body, tagIds: [crypto.randomUUID()] }, "retry")
    expect(failed.status).toBe(403)
    expect(await app.db.createReceipt.count({ where: { workspaceId: who.workspaceId } })).toBe(0)
    const created = await post(who, "links", body, "retry")
    expect(created.status).toBe(201)
    expect(created.replayed).toBeNull()
    expect((await post(who, "links", body)).status).toBe(201)
    expect((await post(who, "links", body)).status).toBe(201)
    expect(await app.db.link.count({ where: { workspaceId: who.workspaceId } })).toBe(3)
  })

  it("expires a key before the cleanup job runs and purges only expired receipts", async () => {
    const who = await setup()
    const body = { domainId: who.domainId, destination }
    const first = await post(who, "links", body, "expire")
    function expire() {
      return app.db.createReceipt.updateMany({
        where: { workspaceId: who.workspaceId },
        data: { expiresAt: new Date(0) },
      })
    }
    await expire()
    const second = await post(who, "links", body, "expire")
    expect(second.status).toBe(201)
    expect(second.body.id).not.toBe(first.body.id)
    await expire()
    await post(who, "links", body, "keep")
    await createJobs(app)["receipt-purge"].run()
    const receipts = await app.db.createReceipt.findMany({
      where: { workspaceId: who.workspaceId },
    })
    expect(receipts).toHaveLength(1)
    expect(receipts[0]?.rowId).not.toBe(second.body.id)
  })

  it("checks current access and separates credentials and workspace grants", async () => {
    const first = await setup()
    const second = await app.createOwner()
    const { userId } = await app.db.membership.findFirstOrThrow({
      where: { workspaceId: first.workspaceId },
    })
    await app.db.membership.create({
      data: { workspaceId: second.workspaceId, userId, role: "admin" },
    })
    const { body: shared } = await app.call<{ id: string; key: string }>(
      "apiKeys/create",
      {
        name: "Both",
        grants: [first, second].map(({ workspaceId }) => ({
          workspaceId,
          domainId: null,
          scopes: ["links:write"],
        })),
      },
      first.owner.cookie,
    )
    const domain = await app.createDomain(null, true)
    const body = { domainId: domain.id, destination }
    function create(workspaceId: string, key = shared.key) {
      return post({ workspaceId, key }, "links", body, "same")
    }
    const one = await create(first.workspaceId)
    const two = await create(second.workspaceId)
    const separate = await create(first.workspaceId, first.key)
    expect([one.status, two.status, separate.status]).toEqual([201, 201, 201])
    expect(new Set([one.body.id, two.body.id, separate.body.id]).size).toBe(3)

    const where = {
      credentialId_workspaceId: { credentialId: shared.id, workspaceId: first.workspaceId },
    }
    await app.db.workspaceGrant.update({ where, data: { domainId: first.domainId } })
    expect((await create(first.workspaceId)).status).toBe(403)
    await app.db.workspaceGrant.delete({ where })
    expect((await create(first.workspaceId)).status).toBe(403)
    expect(await create(second.workspaceId)).toEqual({ ...two, replayed: "true" })
    expect(await app.db.createReceipt.count({ where: { credentialId: shared.id } })).toBe(1)
    await app.db.credential.delete({ where: { id: shared.id } })
    expect((await create(second.workspaceId)).status).toBe(401)
    expect(await app.db.createReceipt.count({ where: { credentialId: shared.id } })).toBe(0)
  })
})
