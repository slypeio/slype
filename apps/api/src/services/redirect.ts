import { db } from "@slype/database"
import { createRedirectHandler } from "@slype/redirect"
import { createPostgresClickStorage } from "@slype/redirect/postgres"
import { env } from "../env"
import { createBackgroundTasks } from "../lib/shutdown"
import { cloudflareKv } from "./cloudflare/config"
import { createLinkLookup } from "./cloudflare/kv-domain-sync"
import { createCountryLookup } from "./country-lookup"

export const linkLookup = createLinkLookup(db, { kvDomainSync: cloudflareKv !== undefined })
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
