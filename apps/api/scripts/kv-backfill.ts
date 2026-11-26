import { db } from "@slype/database"
import { reconcileKv } from "../src/jobs/kv-sync"
import { cloudflareKv } from "../src/services/cloudflare/config"

if (!cloudflareKv) {
  throw new Error(
    "Set CLOUDFLARE_KV_ACCOUNT_ID, CLOUDFLARE_KV_API_TOKEN and CLOUDFLARE_KV_NAMESPACE_ID to fill KV.",
  )
}

const { domains, links, written, deleted } = await reconcileKv({ db, kv: cloudflareKv })

console.log(
  `Checked ${domains} domains and ${links} links: wrote ${written} keys and deleted ${deleted}.`,
)

await db.$disconnect()
