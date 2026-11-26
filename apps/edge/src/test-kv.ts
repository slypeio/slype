import type { KVNamespace } from "@cloudflare/workers-types"
import type { KvKey, KvStore } from "api/testing"

/** Lets the app's KV sync write to the test Worker's KV namespace, as it writes to Cloudflare's. */
export function createBindingKvStore(kv: KVNamespace): KvStore {
  return {
    async putMany(entries) {
      for (const { key, value, metadata } of entries) {
        await kv.put(key, value, { metadata })
      }
    },
    async deleteMany(keys) {
      for (const key of keys) {
        await kv.delete(key)
      }
    },
    async listKeys(prefix) {
      const keys: KvKey[] = []
      let cursor: string | undefined

      do {
        const page = await kv.list<{ hash?: string }>({ prefix, cursor })

        keys.push(...page.keys.map(({ name, metadata }) => ({ name, hash: metadata?.hash })))
        cursor = page.list_complete ? undefined : page.cursor
      } while (cursor)

      return keys
    },
  }
}
