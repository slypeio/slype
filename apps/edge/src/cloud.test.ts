import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { getLinkKey } from "@slype/redirect/edge"
import { createKvSync, createTestApp } from "api/testing"
import { createBindingKvStore } from "./test-kv"
import { createTestWorker, EDGE_SECRET } from "./test-worker"

/** Polls until the check passes, and fails after 10 seconds. */
async function waitFor(check: () => Promise<boolean>, message: string) {
  const deadline = Date.now() + 10_000

  while (!(await check())) {
    if (Date.now() > deadline) {
      throw new Error(message)
    }

    await Bun.sleep(20)
  }
}

/**
 * The cloud version end to end: the real app on its own Postgres database, its KV sync writing to
 * the Worker's KV namespace, and the Worker in `workerd` sending clicks back through its queue.
 */
describe.skipIf(skipWithoutPostgres)("cloud redirect flow", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let worker: Awaited<ReturnType<typeof createTestWorker>>
  let syncOutbox: () => Promise<number>
  const appRequests: string[] = []

  beforeAll(async () => {
    testApp = await createTestApp({ edgeSecret: EDGE_SECRET, kvDomainSync: true })
    worker = await createTestWorker({
      app: request => {
        appRequests.push(new URL(request.url).pathname)
        return testApp.app.request(request)
      },
    })
    syncOutbox = createKvSync({ db: testApp.db, kv: createBindingKvStore(worker.kv) }).syncOutbox
  }, 60_000)

  afterAll(async () => {
    await worker?.dispose()
    await testApp?.drop()
  })

  /** Waits for writes queued outside a transaction, then syncs every pending row. */
  async function sync() {
    await Bun.sleep(20)

    while ((await syncOutbox()) > 0) {
      // A full batch leaves more rows, so the loop runs until none are pending.
    }
  }

  /** A workspace with a verified domain, synced to KV, and an API key. */
  async function createSetup() {
    const owner = await testApp.createOwner()
    const { hostname, id } = await testApp.createDomain(owner.workspaceId)
    const domain = await testApp.db.domain.update({
      where: { id },
      data: { verificationStatus: "verified", verifiedAt: new Date() },
    })
    const key = await testApp.createKey(owner)

    testApp.linkLookup.invalidateDomain(hostname)
    await sync()

    return { ...owner, domain, key, path: `/workspaces/${owner.workspaceId}` }
  }

  type Setup = Awaited<ReturnType<typeof createSetup>>

  async function createLink({ key, path, domain }: Setup, slug: string) {
    const { body } = await testApp.rest<{ id: string }>("POST", `${path}/links`, {
      key,
      body: { domainId: domain.id, slug, destination: "https://acme.com/old" },
    })

    await sync()

    return body
  }

  it("should serve a new link from KV, and its new destination after an edit", async () => {
    const setup = await createSetup()
    const url = `https://${setup.domain.hostname}/launch`
    const link = await createLink(setup, "launch")

    appRequests.length = 0
    const before = await worker.visit(url, { method: "HEAD" })

    await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
      key: setup.key,
      body: { destination: "https://acme.com/new" },
    })
    await sync()

    const after = await worker.visit(url, { method: "HEAD" })
    const stored = await worker.kv.get(await getLinkKey(setup.domain.hostname, "launch"))

    expect(before.headers.get("location")).toBe("https://acme.com/old")
    expect(after.headers.get("location")).toBe("https://acme.com/new")
    expect(JSON.parse(stored ?? "null")).toMatchObject({ destination: "https://acme.com/new" })
    // Both visits found the link in KV, so neither asked the app.
    expect(appRequests).toEqual([])
  })

  it("should stop serving a deleted link", async () => {
    const setup = await createSetup()
    const link = await createLink(setup, "gone")

    await testApp.rest("DELETE", `${setup.path}/links/${link.id}`, { key: setup.key })
    await sync()

    const response = await worker.visit(`https://${setup.domain.hostname}/gone`)

    expect(response.status).toBe(404)
  })

  it("should store a click in Postgres through the queue", async () => {
    const setup = await createSetup()
    const link = await createLink(setup, "clicked")

    const response = await worker.visit(`https://${setup.domain.hostname}/clicked`, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" },
    })

    await waitFor(
      async () => (await testApp.db.click.count({ where: { linkId: link.id } })) > 0,
      "No click reached Postgres",
    )

    const clicks = await testApp.db.click.findMany({ where: { linkId: link.id } })

    expect(response.status).toBe(302)
    expect(clicks).toMatchObject([{ domainId: setup.domain.id, country: "PL", isBot: true }])
  })
})
