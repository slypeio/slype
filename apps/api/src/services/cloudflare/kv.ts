const API_URL = "https://api.cloudflare.com/client/v4"
const REQUEST_TIMEOUT_MS = 30_000

// The bulk endpoints take at most 10,000 keys per request.
const BULK_LIMIT = 10_000

export interface KvEntry {
  key: string
  value: string
  metadata?: { hash: string }
}

/** A stored key, with the hash of its value when the app wrote it. */
export interface KvKey {
  name: string
  hash?: string
}

/** What the KV sync needs from Cloudflare KV. Tests pass an in-memory one. */
export interface KvStore {
  putMany(entries: KvEntry[]): Promise<void>
  deleteMany(keys: string[]): Promise<void>
  listKeys(prefix: string): Promise<KvKey[]>
}

interface KvClientOptions {
  accountId: string
  namespaceId: string
  apiToken: string
  fetch?: typeof fetch
}

interface CloudflareResponse<T> {
  success: boolean
  errors?: { code: number; message: string }[]
  result: T
  result_info?: { cursor?: string }
}

interface BulkResult {
  unsuccessful_keys?: string[]
}

function chunk<T>(items: T[], size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  )
}

/**
 * Reaches one KV namespace through Cloudflare's REST API. It is the only code in the app that talks
 * to Cloudflare KV. Its errors name the endpoint and Cloudflare's message, never the token.
 */
export function createKvClient({
  accountId,
  namespaceId,
  apiToken,
  fetch: send = fetch,
}: KvClientOptions): KvStore {
  const baseUrl = `${API_URL}/accounts/${accountId}/storage/kv/namespaces/${namespaceId}`

  async function request<T>(method: string, path: string, body?: unknown) {
    let response: Response

    try {
      response = await send(`${baseUrl}${path}`, {
        method,
        headers: { authorization: `Bearer ${apiToken}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch {
      // The runtime's error can quote the request, and the request holds the token.
      throw new Error(`Could not reach Cloudflare KV for ${method} ${path.split("?")[0] ?? path}`)
    }

    const payload = (await response.json().catch(() => null)) as CloudflareResponse<T> | null

    if (!response.ok || !payload?.success) {
      const message = payload?.errors?.map(error => error.message).join("; ") ?? "no details"
      throw new Error(`Cloudflare KV answered ${response.status} to ${method}: ${message}`)
    }

    return payload
  }

  function requireAllKeys({ result }: CloudflareResponse<BulkResult | null>) {
    const failed = result?.unsuccessful_keys ?? []

    if (failed.length > 0) {
      throw new Error(`Cloudflare KV refused ${failed.length} keys`)
    }
  }

  return {
    async putMany(entries) {
      for (const batch of chunk(entries, BULK_LIMIT)) {
        requireAllKeys(await request<BulkResult | null>("PUT", "/bulk", batch))
      }
    },

    async deleteMany(keys) {
      for (const batch of chunk(keys, BULK_LIMIT)) {
        requireAllKeys(await request<BulkResult | null>("POST", "/bulk/delete", batch))
      }
    },

    async listKeys(prefix) {
      const keys: KvKey[] = []
      let cursor: string | undefined

      do {
        const query = new URLSearchParams({ prefix, limit: "1000", ...(cursor && { cursor }) })
        const page = await request<{ name: string; metadata?: { hash?: unknown } }[]>(
          "GET",
          `/keys?${query}`,
        )

        keys.push(
          ...page.result.map(({ name, metadata }) => ({
            name,
            ...(typeof metadata?.hash === "string" && { hash: metadata.hash }),
          })),
        )
        cursor = page.result_info?.cursor
      } while (cursor)

      return keys
    },
  }
}
