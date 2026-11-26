import type { RedirectDomain } from "@slype/redirect"
import type { ClickMessage, KvLink } from "@slype/redirect/edge"

// A visitor waits on a lookup, so a slow app counts as a failed one.
const LOOKUP_TIMEOUT_MS = 5000
const SAVE_TIMEOUT_MS = 30_000

/** The app answered, but not with success. The status says whether a retry can help. */
export class AppResponseError extends Error {
  constructor(
    readonly status: number,
    path: string,
  ) {
    super(`The app answered ${status} to ${path}`)
  }
}

interface AppClientOptions {
  appUrl: string
  secret: string
  fetch?: typeof fetch
}

interface AppRequestInit extends RequestInit {
  timeoutMs: number
}

/** Reaches the app's `/api/edge` routes, which only a caller with the shared secret may use. */
export function createAppClient({ appUrl, secret, fetch: send = fetch }: AppClientOptions) {
  async function request(path: string, { timeoutMs, ...init }: AppRequestInit, query?: string) {
    const headers = new Headers(init.headers)
    const url = new URL(`/api/edge${path}`, appUrl)

    headers.set("authorization", `Bearer ${secret}`)
    url.search = query ?? ""

    const response = await send(url, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) })

    if (!response.ok) {
      throw new AppResponseError(response.status, path)
    }

    return response
  }

  /** Asks a lookup route, which a visitor waits on. */
  async function lookup<T>(path: string, params: Record<string, string>) {
    const query = new URLSearchParams(params).toString()
    const response = await request(path, { timeoutMs: LOOKUP_TIMEOUT_MS }, query)

    return (await response.json()) as T
  }

  return {
    async findDomain(hostname: string) {
      const { domain } = await lookup<{ domain: RedirectDomain | null }>("/domain", { hostname })

      return domain
    },

    async findLink(domainId: string, slug: string) {
      // `slug` is the link's stored slug, which can differ from the visit's in a non-ASCII case.
      return lookup<{ link: KvLink | null; slug: string | null }>("/link", { domainId, slug })
    },

    async saveClicks(clicks: ClickMessage[]) {
      await request("/clicks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clicks }),
        timeoutMs: SAVE_TIMEOUT_MS,
      })
    },
  }
}

export type AppClient = ReturnType<typeof createAppClient>
