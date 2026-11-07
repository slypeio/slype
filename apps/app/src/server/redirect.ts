import { db } from "@wend/database"
import { createRedirectHandler } from "@wend/redirect"
import { createPostgresClickStorage, createPostgresLinkLookup } from "@wend/redirect/postgres"
import { createCountryLookup } from "~/server/country-lookup"
import { env } from "~/server/env"
import { createBackgroundTasks } from "~/server/shutdown"

export const linkLookup = createPostgresLinkLookup(db)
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
