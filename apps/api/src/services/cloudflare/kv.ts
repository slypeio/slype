import { chunk } from "@underpin/utils"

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

interface StoredKey {
  name: string
  metadata?: { hash?: unknown }
}

/** Cloudflare accepted the request but refused these keys. Every other key was written. */
export class KvRefusedKeysError extends Error {
  constructor(readonly keys: string[]) {
    super(`Cloudflare KV refused ${keys.length} keys`)
    this.name = "KvRefusedKeysError"
  }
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

  /** Sends every chunk, then throws once with every key Cloudflare refused. */
  async function sendBulk(method: string, path: string, items: unknown[]) {
    const refused: string[] = []

    for (const batch of chunk(items, BULK_LIMIT)) {
      const { result } = await request<BulkResult | null>(method, path, batch)

      refused.push(...(result?.unsuccessful_keys ?? []))
    }

    if (refused.length > 0) {
      throw new KvRefusedKeysError(refused)
    }
  }

  return {
    async putMany(entries) {
      await sendBulk("PUT", "/bulk", entries)
    },

    async deleteMany(keys) {
      await sendBulk("POST", "/bulk/delete", keys)
    },

    async listKeys(prefix) {
      const keys: KvKey[] = []
      let cursor: string | undefined

      do {
        const query = new URLSearchParams({ prefix, limit: "1000", ...(cursor && { cursor }) })
        const page = await request<StoredKey[]>("GET", `/keys?${query}`)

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
