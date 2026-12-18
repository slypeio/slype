import { createProxy, type ProxyHandler } from "highseat/proxy"
import { handleUpdateCheck, UPDATE_CHECK_PATH, type UpdateCheckEnv } from "~/lib/update-check"
import { handleWaitlist, type WaitlistEnv } from "~/lib/waitlist"
import { WAITLIST_PATH } from "~/lib/waitlist-path"

// The Durable Object that counts installs. Cloudflare finds its class among the Worker's exports.
export { UpdateChecks } from "~/lib/update-check"

interface Env extends WaitlistEnv, UpdateCheckEnv {
  /** The prerendered site in `dist/client`. */
  ASSETS: { fetch: (request: Request) => Promise<Response> }
}

// The prerendered `/404` route. Assets serve `404.html` at the path without its extension.
const NOT_FOUND_PATH = "/404"

let proxy: ProxyHandler | undefined

/** The file at the request's path, or `404.html` with a 404 status when there is none. */
async function fetchAsset(request: Request, env: Env) {
  const response = await env.ASSETS.fetch(request)
  if (response.status !== 404) {
    return response
  }

  const page = await env.ASSETS.fetch(new Request(new URL(NOT_FOUND_PATH, request.url)))
  return new Response(page.body, { status: 404, headers: page.headers })
}

/**
 * Runs for `/api/*`, which `run_worker_first` in `wrangler.jsonc` sends here, and for a request no
 * prerendered file matches. The waitlist and update check routes go to their handlers, the
 * Highseat proxy path goes to `highseat/proxy`, and everything else gets `404.html`. The proxy
 * reads `HIGHSEAT_PATH` and `HIGHSEAT_SECRET` from the Worker's environment, so it is created on
 * the first request, once `process.env` holds them. Without either one the proxy is off and its
 * path gets a 404 too.
 */
export default {
  fetch(request: Request, env: Env) {
    const { pathname } = new URL(request.url)

    if (pathname === WAITLIST_PATH) {
      return handleWaitlist(request, env)
    }

    if (pathname === UPDATE_CHECK_PATH) {
      return handleUpdateCheck(request, env)
    }

    proxy ??= createProxy({ clientIp: "cloudflare", fallback: next => fetchAsset(next, env) })
    return proxy(request)
  },
}
