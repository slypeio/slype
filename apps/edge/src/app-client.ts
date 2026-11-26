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

/** Reaches the app's `/api/edge` routes, which only a caller with the shared secret may use. */
export function createAppClient({ appUrl, secret, fetch: send = fetch }: AppClientOptions) {
  async function request(path: string, init: RequestInit & { timeoutMs: number }) {
    const { timeoutMs, ...rest } = init
    const headers = new Headers(rest.headers)

    headers.set("authorization", `Bearer ${secret}`)

    const response = await send(new URL(`/api/edge${path}`, appUrl), {
      ...rest,
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    })

    if (!response.ok) {
      throw new AppResponseError(response.status, path.split("?")[0] ?? path)
    }

    return response
  }

  return {
    async findDomain(hostname: string) {
      const query = new URLSearchParams({ hostname })
      const response = await request(`/domain?${query}`, { timeoutMs: LOOKUP_TIMEOUT_MS })
      const { domain } = (await response.json()) as { domain: RedirectDomain | null }

      return domain
    },

    async findLink(domainId: string, slug: string) {
      const query = new URLSearchParams({ domainId, slug })
      const response = await request(`/link?${query}`, { timeoutMs: LOOKUP_TIMEOUT_MS })
      // `slug` is the link's stored slug, which can differ from the visit's in a non-ASCII case.
      return (await response.json()) as { link: KvLink | null; slug: string | null }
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
