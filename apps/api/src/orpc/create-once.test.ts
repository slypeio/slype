import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { z } from "zod"
import { createJobs } from "../jobs/registry"
import { createTestApp } from "../test-app"

const destination = "https://example.com/first"
const createdItem = z.looseObject({ id: z.uuid() })
const failedRequest = z.looseObject({ code: z.string(), id: z.never().optional() })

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
    const payload = await response.json()
    return {
      status: response.status,
      replayed: response.headers.get("Idempotent-Replayed"),
      body: response.ok ? createdItem.parse(payload) : failedRequest.parse(payload),
    }
  }

  async function waitForBlockedRequest() {
    const deadline = Date.now() + 3000
    while (Date.now() < deadline) {
      const [row] = await app.db.$queryRaw<{ waiting: boolean }[]>`
        SELECT EXISTS (
          SELECT FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
        ) AS waiting
      `
      if (row?.waiting) {
        return
      }
      await Bun.sleep(10)
    }
    throw new Error("The retry did not wait for the lock.")
  }

  async function expectPrivateFailure(request: () => ReturnType<typeof post>, sensitive: string[]) {
    const logged = spyOn(console, "error").mockImplementation(() => {})
    try {
      const response = await request()
      expect(response.status).toBe(500)
      expect(response.replayed).toBeNull()
      const output = Bun.inspect([response.body, logged.mock.calls], { depth: 10 })
      for (const value of sensitive) {
        expect(output).not.toContain(value)
      }
    } finally {
      logged.mockRestore()
    }
  }

  it("replays an existing receipt with the original key, request bytes and dates", async () => {
    const who = await setup()
    const { workspaceId } = who
    const { credentialId } = await app.db.workspaceGrant.findFirstOrThrow({
      where: { workspaceId },
    })
    const tag = await app.db.tag.create({ data: { workspaceId, name: "Renamed", color: "red" } })
    const saved = {
      id: tag.id,
      name: "Launch",
      color: "blue",
      workspaceId,
      createdAt: tag.createdAt.toISOString(),
    }
    const body = JSON.stringify({ color: "blue", name: "Launch", workspaceId })
    const request = `POST /api/v1/workspaces/${workspaceId}/tags\n${body}`
    const receipt = await app.db.createReceipt.create({
      data: {
        credentialId,
        workspaceId,
        keyHash: new Bun.CryptoHasher("sha256").update("old-client").digest("hex"),
        requestHash: new Bun.CryptoHasher("sha256").update(request).digest("hex"),
        rowId: tag.id,
        response: JSON.stringify(saved),
        expiresAt: new Date(Date.now() + 60_000),
      },
    })
    expect(await post(who, "tags", { name: " Launch ", color: "blue" }, "old-client")).toEqual({
      status: 201,
      replayed: "true",
      body: saved,
    })
    expect(await app.db.createReceipt.findFirst({ where: { workspaceId } })).toEqual(receipt)
  })

  it("rejects changed input racing the first request and honors only the winner on retry", async () => {
    const who = await setup()
    function create(notes: string) {
      return post(who, "links", { domainId: who.domainId, destination, notes }, "race")
    }
    const [first, second] = await Promise.all([create("First"), create("Second")])
    const [winner, conflict] = first.status === 201 ? [first, second] : [second, first]
    expect(winner).toMatchObject({ status: 201, replayed: null })
    expect(conflict).toMatchObject({ status: 409, replayed: null })
    expect(await app.db.link.count({ where: { workspaceId: who.workspaceId } })).toBe(1)
    expect(await create(winner === first ? "First" : "Second")).toEqual({
      ...winner,
      replayed: "true",
    })
  })

  function linkEvents(workspaceId: string) {
    return app.tracked
      .getEvents("link_created")
      .filter(event => event.properties.workspaceId === workspaceId)
  }

  it("rolls back the link, tag assignment and sync write when saving the receipt fails", async () => {
    const who = await setup()
    const { workspaceId, domainId } = who
    const domain = await app.db.domain.findUniqueOrThrow({ where: { id: domainId } })
    const tag = await app.db.tag.create({
      data: { workspaceId, name: "Newsletter", color: "blue" },
    })
    const body = { domainId, destination, tagIds: [tag.id], notes: "Private draft" }
    function create() {
      return post(who, "links", body, "lost-reply")
    }
    await app.db
      .$executeRaw`ALTER TABLE "CreateReceipt" ADD CONSTRAINT refuse_receipt CHECK (false) NOT VALID`
    try {
      await expectPrivateFailure(create, [body.notes, destination, who.key, "lost-reply"])
    } finally {
      await app.db.$executeRaw`ALTER TABLE "CreateReceipt" DROP CONSTRAINT refuse_receipt`
    }
    expect(await app.db.link.count({ where: { workspaceId } })).toBe(0)
    expect(await app.db.linkTag.count({ where: { tagId: tag.id } })).toBe(0)
    expect(await app.db.outbox.count({ where: { hostname: domain.hostname } })).toBe(0)
    expect(await app.db.createReceipt.count({ where: { workspaceId } })).toBe(0)
    expect(linkEvents(workspaceId)).toHaveLength(0)

    // Discard the first successful response, as a client with a broken connection would.
    await create()
    const replay = await create()
    const link = await app.db.link.findFirstOrThrow({ where: { workspaceId } })
    expect(replay).toMatchObject({
      status: 201,
      replayed: "true",
      body: { id: link.id, workspaceId, tags: [{ id: tag.id }] },
    })
    expect(await app.db.outbox.count({ where: { hostname: domain.hostname } })).toBe(1)
    expect(linkEvents(workspaceId)).toHaveLength(1)
  })

  it("keeps a failed commit out of the response, logs and creation events", async () => {
    const who = await setup()
    const { workspaceId, domainId } = who
    const notes = "Private launch date"
    await app.db.$executeRaw`
      CREATE FUNCTION reject_commit() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION '%', NEW.response; END
      $$ LANGUAGE plpgsql
    `
    await app.db.$executeRaw`
      CREATE CONSTRAINT TRIGGER reject_commit AFTER INSERT ON "CreateReceipt"
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reject_commit()
    `
    try {
      await expectPrivateFailure(
        () => post(who, "links", { domainId, destination, notes }, "commit"),
        [notes, destination, who.key],
      )
    } finally {
      await app.db.$executeRaw`DROP TRIGGER reject_commit ON "CreateReceipt"`
      await app.db.$executeRaw`DROP FUNCTION reject_commit()`
    }
    expect(await app.db.link.count({ where: { workspaceId } })).toBe(0)
    expect(await app.db.createReceipt.count({ where: { workspaceId } })).toBe(0)
    expect(linkEvents(workspaceId)).toHaveLength(0)
  })

  it("keeps an unreadable receipt even when an internal caller can replace deleted items", async () => {
    const who = await setup()
    function create() {
      return post(who, "tags", { name: "Private report" }, "report", true)
    }
    const first = await create()
    const where = { workspaceId: who.workspaceId }
    for (const response of [
      '{"name":"Private report"',
      JSON.stringify({ ...first.body, id: crypto.randomUUID() }),
    ]) {
      await app.db.createReceipt.updateMany({ where, data: { response } })
      await expectPrivateFailure(create, ["Private report", who.key])
      expect(await app.db.createReceipt.findFirst({ where })).toMatchObject({
        response,
        rowId: first.body.id,
      })
    }
  })

  it("keeps the original result when the internal check for a deleted tag fails", async () => {
    const who = await setup()
    function create() {
      return post(who, "tags", { name: "Planning" }, "planning", true)
    }
    const first = await create()
    await app.db.$executeRaw`ALTER TABLE "Tag" RENAME TO unavailable_tags`
    try {
      await expectPrivateFailure(create, [who.key, "Planning"])
    } finally {
      await app.db.$executeRaw`ALTER TABLE unavailable_tags RENAME TO "Tag"`
    }
    expect(await create()).toEqual({ ...first, replayed: "true" })
  })

  it("refuses a replay if the grant loses write access while waiting on the original lock", async () => {
    const who = await setup()
    const { workspaceId } = who
    function create() {
      return post(who, "tags", { name: "Reports" }, "reports", true)
    }
    const first = await create()
    const { credentialId, keyHash } = await app.db.createReceipt.findFirstOrThrow({
      where: { workspaceId },
    })
    const identity = JSON.stringify({ credentialId, workspaceId, keyHash })
    const { pending } = await app.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${identity}, 0))`
      const pending = create()
      await waitForBlockedRequest()
      await tx.workspaceGrant.updateMany({
        where: { workspaceId },
        data: { scopes: ["tags:read"] },
      })
      return { pending }
    })
    expect(await pending).toMatchObject({ status: 403, replayed: null })
    expect(await app.db.createReceipt.findFirst({ where: { workspaceId } })).toMatchObject({
      rowId: first.body.id,
    })
  })

  it("does not remove a newer receipt during an internal replacement", async () => {
    const who = await setup()
    const { workspaceId } = who
    function create() {
      return post(who, "tags", { name: "Draft" }, "draft", true)
    }
    const first = await create()
    await app.db.tag.delete({ where: { id: first.body.id } })
    const newer = await app.db.tag.create({ data: { workspaceId, name: "Edited", color: "red" } })
    const response = JSON.stringify({ ...newer, name: "Draft" })
    await expectPrivateFailure(async () => {
      const { pending } = await app.db.$transaction(async tx => {
        // Pause the existence check after the retry has read the old receipt.
        await tx.$executeRaw`LOCK TABLE "Tag" IN ACCESS EXCLUSIVE MODE`
        const pending = create()
        await waitForBlockedRequest()
        await tx.createReceipt.updateMany({
          where: { workspaceId },
          data: { rowId: newer.id, response },
        })
        return { pending }
      })
      return pending
    }, [who.key, "Draft"])
    expect(await app.db.tag.count({ where: { workspaceId } })).toBe(1)
    expect(await create()).toMatchObject({
      status: 201,
      replayed: "true",
      body: { id: newer.id, name: "Draft" },
    })
  })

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
    expect(linkEvents(workspaceId)).toHaveLength(1)

    const receipt = await app.db.createReceipt.findFirstOrThrow({ where: { workspaceId } })
    const normalized = JSON.stringify({ destination, domainId, notes: null, tagIds: [] })
    const bytes = `POST /api/v1/workspaces/${workspaceId}/links\n${normalized}`
    expect(receipt.requestHash).toBe(new Bun.CryptoHasher("sha256").update(bytes).digest("hex"))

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
    expect(await post(who, "tags", { name: "Changed" }, "mcp:reports", true)).toMatchObject({
      status: 409,
      replayed: null,
    })
    const [one, two] = await Promise.all([create(true), create(true)])
    expect([one.status, two.status]).toEqual([201, 201])
    expect([one.replayed, two.replayed]).toEqual(expect.arrayContaining([null, "true"]))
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
