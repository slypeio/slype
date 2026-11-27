import type { KVNamespace, Queue } from "@cloudflare/workers-types"
import type { ClickMessage } from "@slype/redirect/edge"
import {
  Miniflare,
  type Request as MiniflareRequest,
  type Response as MiniflareResponse,
} from "miniflare"

export const APP_URL = "https://app.slype.test"
export const EDGE_SECRET = "edge-secret-that-is-long-enough-for-tests"

// The same date as `wrangler.jsonc`.
const COMPATIBILITY_DATE = "2026-08-01"

type AppHandler = (request: Request) => Response | Promise<Response>

interface TestWorkerOptions {
  app: AppHandler // Answers the Worker's requests to the app.
  country?: string // What Cloudflare reports as the visitor's country.
}

let script: Promise<string> | undefined

/** Polls until the check passes, and fails after 10 seconds. */
export async function waitFor(check: () => boolean | Promise<boolean>, message: string) {
  const deadline = Date.now() + 10_000

  while (!(await check())) {
    if (Date.now() > deadline) {
      throw new Error(message)
    }

    await Bun.sleep(20)
  }
}

/** Bundles `src/index.ts` once per test file, the way `wrangler deploy` does. */
function buildScript() {
  script ??= Bun.build({
    entrypoints: [new URL("index.ts", import.meta.url).pathname],
    target: "browser",
    format: "esm",
  }).then(async build => {
    const [output] = build.outputs

    if (!build.success || !output) {
      throw new Error(
        `Could not bundle the Worker: ${build.logs.map(log => log.message).join("\n")}`,
      )
    }

    return output.text()
  })

  return script
}

/**
 * Runs the real Worker in `workerd` through Miniflare, with a local KV namespace and queue. Requests
 * the Worker sends to `APP_URL` reach `app`, and nothing leaves the machine.
 */
export async function createTestWorker({ app, country = "PL" }: TestWorkerOptions) {
  const miniflare = new Miniflare({
    modules: true,
    script: await buildScript(),
    compatibilityDate: COMPATIBILITY_DATE,
    kvNamespaces: ["LINKS"],
    queueProducers: { CLICKS: "slype-clicks" },
    queueConsumers: { "slype-clicks": { maxBatchSize: 100, maxBatchTimeout: 0 } },
    bindings: { APP_URL, EDGE_API_SECRET: EDGE_SECRET },
    cf: { country },
    outboundService: async (request: MiniflareRequest) => {
      // Miniflare hands over its own `Request` class, so the app gets a copy in Bun's.
      const body = ["GET", "HEAD"].includes(request.method)
        ? undefined
        : await request.arrayBuffer()
      const response = await app(
        new Request(request.url, { method: request.method, headers: [...request.headers], body }),
      )

      return response as unknown as MiniflareResponse
    },
  })
  const kv = (await miniflare.getKVNamespace("LINKS")) as unknown as KVNamespace
  const queue = (await miniflare.getQueueProducer("CLICKS")) as unknown as Queue<ClickMessage>

  async function visit(url: string, init: RequestInit = {}) {
    // Under Bun, Miniflare loses the URL it was given and the Worker sees its local address. This
    // header is how Miniflare passes the URL on, so setting it keeps the visitor's hostname.
    const headers = new Headers(init.headers)
    headers.set("MF-Original-URL", url)

    const response = await miniflare.dispatchFetch(url, {
      ...(init as object),
      headers: [...headers],
      redirect: "manual",
    })

    return response as unknown as Response
  }

  return { kv, queue, visit, dispose: () => miniflare.dispose() }
}
