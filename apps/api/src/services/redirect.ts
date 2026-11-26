import { db } from "@slype/database"
import { createRedirectHandler } from "@slype/redirect"
import { createPostgresClickStorage, createPostgresLinkLookup } from "@slype/redirect/postgres"
import { env } from "../env"
import { withKvDomainSync } from "../jobs/kv-sync"
import { createBackgroundTasks } from "../lib/shutdown"
import { cloudflareKv } from "./cloudflare/config"
import { createCountryLookup } from "./country-lookup"

// With Cloudflare set up, a domain change also queues the domain for the Worker's KV.
export const linkLookup = cloudflareKv
  ? withKvDomainSync(createPostgresLinkLookup(db), db)
  : createPostgresLinkLookup(db)
export const clickStorage = createPostgresClickStorage(db)
export const backgroundTasks = createBackgroundTasks()

const countryLookup = createCountryLookup({
  path: env.COUNTRY_DATABASE_PATH,
  trustedProxies: env.TRUSTED_PROXIES,
})
const redirectHandler = createRedirectHandler({ linkLookup, clickStorage, countryLookup })

export function handleRedirect(request: Request) {
  return redirectHandler(request, backgroundTasks.waitUntil)
}
