import {
  Miniflare,
  type Request as MiniflareRequest,
  type RequestInit,
  Response as MiniflareResponse,
} from "miniflare"
import type { Env } from "./env"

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
  async function handleOutbound(request: MiniflareRequest) {
    // Miniflare hands over its own `Request` class, so the app gets a copy in Bun's.
    const body = ["GET", "HEAD"].includes(request.method) ? undefined : await request.arrayBuffer()
    const response = await app(
      new Request(request.url, { method: request.method, headers: [...request.headers], body }),
    )

    return new MiniflareResponse(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: [...response.headers],
    })
  }

  const miniflare = new Miniflare({
    cf: { country },
    enableDevRegistry: false,
    workers: [
      {
        config: {
          name: "slype-edge",
          compatibilityDate: COMPATIBILITY_DATE,
          manifest: {
            mainModule: "index.js",
            modules: { "index.js": { type: "esm", contents: await buildScript() } },
          },
          env: {
            APP_URL: { type: "text", value: APP_URL },
            EDGE_API_SECRET: { type: "text", value: EDGE_SECRET },
            LINKS: { type: "kv", id: "LINKS" },
            CLICKS: { type: "queue", name: "slype-clicks" },
          },
          triggers: [
            { type: "queue", name: "slype-clicks", maxBatchSize: 100, maxBatchTimeout: 0 },
          ],
        },
        dev: { outboundService: { type: "fetcher", handler: handleOutbound } },
      },
    ],
  })
  const { LINKS: kv, CLICKS: queue } = await miniflare.getBindings<Env>()
  const worker = await miniflare.getWorker()

  function visit(url: string, init: RequestInit = {}) {
    // Bun skips the dispatcher that redirects dispatchFetch to workerd. The Worker proxy keeps
    // the visitor's URL and sends the request to the local runtime.
    return worker.fetch(url, { ...init, redirect: "manual" })
  }

  return { kv, queue, visit, dispose: () => miniflare.dispose() }
}
