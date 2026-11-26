import { describe } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { runRedirectContract } from "@slype/redirect/contract"
import { createTestApp } from "api/testing"
import { createAppClient } from "./app-client"
import { createQueueClickStorage } from "./clicks"
import { createKvLinkLookup, createMissCache } from "./kv-lookup"
import { APP_URL, createTestWorker, EDGE_SECRET } from "./test-worker"

/**
 * The redirect contract against the cloud adapters: the KV lookup with the app behind it, and the
 * queue, whose consumer runs in `workerd` and sends clicks to the app's Postgres.
 */
describe.skipIf(skipWithoutPostgres)("cloud adapters", () => {
  runRedirectContract(async () => {
    const testApp = await createTestApp({ edgeSecret: EDGE_SECRET })
    const delivery = { sent: 0, delivered: 0 }
    const worker = await createTestWorker({
      app: async request => {
        const isClicks = new URL(request.url).pathname === "/api/edge/clicks"
        const count = isClicks
          ? ((await request.clone().json()) as { clicks: unknown[] }).clicks.length
          : 0
        const response = await testApp.app.request(request)

        if (response.ok) {
          delivery.delivered += count
        }

        return response
      },
    })
    const { db } = testApp
    const { id: workspaceId } = await db.workspace.create({
      data: { name: "Contract", slug: "contract" },
    })
    const app = createAppClient({
      appUrl: APP_URL,
      secret: EDGE_SECRET,
      fetch: ((input: string | URL | Request, init?: RequestInit) =>
        testApp.app.request(new Request(input, init))) as typeof fetch,
    })
    const tasks: Promise<unknown>[] = []
    const queueStorage = createQueueClickStorage(worker.queue)

    return {
      linkLookup: createKvLinkLookup({
        kv: worker.kv,
        app,
        waitUntil: task => tasks.push(task),
        misses: createMissCache(),
      }),
      clickStorage: {
        async record(click) {
          delivery.sent += 1
          await queueStorage.record(click)
        },
      },
      async createDomain(input) {
        const domain = await db.domain.create({ data: { workspaceId, ...input } })
        const { id, hostname, verificationStatus, rootUrl, notFoundUrl } = domain
        return { id, hostname, verificationStatus, rootUrl, notFoundUrl }
      },
      async createLink({ domain, ...input }) {
        const link = await db.link.create({ data: { workspaceId, domainId: domain.id, ...input } })
        return { id: link.id, destination: link.destination, status: link.status }
      },
      async deleteLink(link) {
        await db.link.delete({ where: { id: link.id } })
      },
      async deleteDomain(domain) {
        await db.domain.delete({ where: { id: domain.id } })
      },
      async settleClicks() {
        const deadline = Date.now() + 10_000

        await Promise.all(tasks)

        while (delivery.delivered < delivery.sent) {
          if (Date.now() > deadline) {
            throw new Error("The queue did not deliver every click within 10 seconds")
          }

          await Bun.sleep(20)
        }
      },
      async listClicks(domainId) {
        const clicks = await db.click.findMany({
          where: { domainId },
          orderBy: { clickedAt: "asc" },
        })
        return clicks.map(({ id: _id, ...click }) => click)
      },
      async close() {
        await worker.dispose()
        await testApp.drop()
      },
    }
  })
})
