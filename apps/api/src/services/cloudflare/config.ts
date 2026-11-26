import { env } from "../../env"
import { createKvClient } from "./kv"

const { CLOUDFLARE_KV_ACCOUNT_ID, CLOUDFLARE_KV_API_TOKEN, CLOUDFLARE_KV_NAMESPACE_ID } = env

function createConfiguredKv() {
  const values = [CLOUDFLARE_KV_ACCOUNT_ID, CLOUDFLARE_KV_API_TOKEN, CLOUDFLARE_KV_NAMESPACE_ID]

  if (values.every(value => value === undefined)) {
    return
  }

  if (!CLOUDFLARE_KV_ACCOUNT_ID || !CLOUDFLARE_KV_API_TOKEN || !CLOUDFLARE_KV_NAMESPACE_ID) {
    console.warn(
      "KV sync is off: set CLOUDFLARE_KV_ACCOUNT_ID, CLOUDFLARE_KV_API_TOKEN and CLOUDFLARE_KV_NAMESPACE_ID together.",
    )
    return
  }

  return createKvClient({
    accountId: CLOUDFLARE_KV_ACCOUNT_ID,
    apiToken: CLOUDFLARE_KV_API_TOKEN,
    namespaceId: CLOUDFLARE_KV_NAMESPACE_ID,
  })
}

/** The Worker's KV namespace, or nothing on an install without Cloudflare, such as self-hosting. */
export const cloudflareKv = createConfiguredKv()
