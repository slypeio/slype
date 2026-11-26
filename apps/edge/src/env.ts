import type { KVNamespace, Queue } from "@cloudflare/workers-types"
import type { ClickMessage } from "@slype/redirect/edge"

/** The Worker's bindings, as `wrangler.jsonc` declares them. */
export interface Env {
  LINKS: KVNamespace // Domains and links, keyed as `@slype/redirect/edge` describes.
  CLICKS: Queue<ClickMessage> // Clicks on their way to the app.
  APP_URL: string // Where the app answers, such as https://app.slype.io.
  EDGE_API_SECRET: string // The app's `EDGE_API_SECRET`, set with `wrangler secret put`.
}
