import type { ExecutionContext, MessageBatch } from "@cloudflare/workers-types"
import { createRedirectHandler } from "@slype/redirect"
import type { ClickMessage } from "@slype/redirect/edge"
import { createAppClient } from "./app-client"
import { cloudflareCountryLookup, createQueueClickStorage, forwardClicks } from "./clicks"
import type { Env } from "./env"
import { createKvLinkLookup, createMissCache } from "./kv-lookup"

// One per isolate, so misses carry over between requests that the same isolate serves.
const misses = createMissCache()

const CERTIFICATE_PATHS = ["/.well-known/acme-challenge/", "/.well-known/pki-validation/"]

function getAppClient(env: Env) {
  return createAppClient({ appUrl: env.APP_URL, secret: env.EDGE_API_SECRET })
}

/**
 * Serves every short-link hostname in the cloud version, with the same handler as self-hosting.
 * The handlers take the DOM's `Request`, which the shared handler expects, rather than the one in
 * `@cloudflare/workers-types`, so the object is not checked against `ExportedHandler`.
 */
export default {
  fetch(request: Request, env: Env, context: ExecutionContext) {
    // Cloudflare for SaaS proves a custom hostname and issues its certificate on these paths, so
    // they go on to Cloudflare unchanged. No slug can start with `.well-known`.
    if (CERTIFICATE_PATHS.some(path => new URL(request.url).pathname.startsWith(path))) {
      return fetch(request)
    }

    function waitUntil(task: Promise<unknown>) {
      context.waitUntil(task)
    }
    const handleRedirect = createRedirectHandler({
      linkLookup: createKvLinkLookup({ kv: env.LINKS, app: getAppClient(env), waitUntil, misses }),
      clickStorage: createQueueClickStorage(env.CLICKS),
      countryLookup: cloudflareCountryLookup,
    })

    return handleRedirect(request, waitUntil)
  },

  async queue(batch: MessageBatch<ClickMessage>, env: Env) {
    await forwardClicks(batch, getAppClient(env))
  },
}
