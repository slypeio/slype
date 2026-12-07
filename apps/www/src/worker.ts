import { handleWaitlist, type WaitlistEnv } from "~/lib/waitlist"
import { WAITLIST_PATH } from "~/lib/waitlist-path"

interface Env extends WaitlistEnv {
  /** The prerendered site in `dist/client`. */
  ASSETS: { fetch: (request: Request) => Promise<Response> }
}

/**
 * Runs only for `/api/*`, which `run_worker_first` in `wrangler.jsonc` sends here. Every page is
 * a prerendered file that Cloudflare serves without the Worker.
 */
export default {
  fetch(request: Request, env: Env) {
    const { pathname } = new URL(request.url)

    if (pathname === WAITLIST_PATH) {
      return handleWaitlist(request, env)
    }

    return env.ASSETS.fetch(request)
  },
}
