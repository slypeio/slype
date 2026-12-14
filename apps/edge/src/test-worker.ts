import {
  Miniflare,
  type Request as MiniflareRequest,
  type RequestInit,
  Response as MiniflareResponse,
} from "miniflare"
import type { Env } from "./env"

type AppHandler = (request: Request) => Response | Promise<Response>

interface TestWorkerOptions {
  app: AppHandler
  country?: string
}

export const APP_URL = "https://app.slype.test"
export const EDGE_SECRET = "edge-secret-that-is-long-enough-for-tests"

// Keep the compatibility date in sync with `wrangler.jsonc`.
const COMPATIBILITY_DATE = "2026-08-01"
const CLICKS_QUEUE = "slype-clicks"
const MAIN_MODULE = "index.js"

let script: Promise<string> | undefined

/** Bundles the Worker once per test file. */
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

/** Polls until the check passes or 10 seconds elapse. */
export async function waitFor(check: () => boolean | Promise<boolean>, message: string) {
  const deadline = Date.now() + 10_000

  while (!(await check())) {
    if (Date.now() > deadline) {
      throw new Error(message)
    }

    await Bun.sleep(20)
  }
}

/** Runs the Worker in `workerd` with local KV and Queues. All outbound requests go to `app`. */
export async function createTestWorker({ app, country = "PL" }: TestWorkerOptions) {
  async function handleOutbound(request: MiniflareRequest) {
    // Bun and Miniflare use different Request and Response classes.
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
            mainModule: MAIN_MODULE,
            modules: { [MAIN_MODULE]: { type: "esm", contents: await buildScript() } },
          },
          env: {
            APP_URL: { type: "text", value: APP_URL },
            EDGE_API_SECRET: { type: "text", value: EDGE_SECRET },
            LINKS: { type: "kv", id: "LINKS" },
            CLICKS: { type: "queue", name: CLICKS_QUEUE },
          },
          triggers: [{ type: "queue", name: CLICKS_QUEUE, maxBatchSize: 100, maxBatchTimeout: 0 }],
        },
        dev: { outboundService: { type: "fetcher", handler: handleOutbound } },
      },
    ],
  })
  const { LINKS: kv, CLICKS: queue } = await miniflare.getBindings<Env>()
  const worker = await miniflare.getWorker()

  function visit(url: string, init: RequestInit = {}) {
    // Under Bun, dispatchFetch tries to resolve the visitor's hostname. The proxy stays local.
    return worker.fetch(url, { ...init, redirect: "manual" })
  }

  return { kv, queue, visit, dispose: () => miniflare.dispose() }
}
