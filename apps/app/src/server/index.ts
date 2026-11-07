import { db } from "@wend/database"
import { createApp } from "~/server/app"
import { createAuth } from "~/server/auth"
import { caddyDomainSetup } from "~/server/domains/caddy-setup"
import { createDnsResolver } from "~/server/domains/dns"
import { createDomainChecker, startDomainChecks } from "~/server/domains/domain-checker"
import type { DomainServices } from "~/server/domains/verification"
import { API_PORT, BETTER_AUTH_SECRET, BETTER_AUTH_URL, TRUSTED_PROXIES } from "~/server/env"
import { createFaviconService } from "~/server/favicons"
import { createServerFetch } from "~/server/host-routing"
import { backgroundTasks, clickStorage, handleRedirect, linkLookup } from "~/server/redirect"
import { createShutdown } from "~/server/shutdown"

if (!BETTER_AUTH_SECRET) {
  throw new Error("BETTER_AUTH_SECRET is not set. Generate one with `openssl rand -base64 32`.")
}

if (!BETTER_AUTH_URL) {
  throw new Error("BETTER_AUTH_URL is not set. Use the address the dashboard is served from.")
}

const auth = createAuth({
  db,
  secret: BETTER_AUTH_SECRET,
  baseURL: BETTER_AUTH_URL,
  trustedProxies: TRUSTED_PROXIES,
})
const dashboardHostname = new URL(BETTER_AUTH_URL).hostname
const domains: DomainServices = {
  resolver: createDnsResolver(),
  setup: caddyDomainSetup,
  invalidateDomain: hostname => linkLookup.invalidateDomain(hostname),
  dashboardHostname,
}
const favicons = createFaviconService()
const app = createApp({ db, auth, linkLookup, domains, dubFetch: fetch, favicons })
const server = Bun.serve({
  port: API_PORT,
  fetch: createServerFetch({
    dashboardHostname,
    app,
    handleRedirect,
    trustedProxies: TRUSTED_PROXIES,
  }),
})

console.log(`API listening on ${server.url}`)

startDomainChecks(createDomainChecker({ db, domains }))

const shutDown = createShutdown({ server, backgroundTasks, clickStorage })

async function exitAfterShutdown() {
  await shutDown()
  process.exit(0)
}

process.once("SIGINT", () => void exitAfterShutdown())
process.once("SIGTERM", () => void exitAfterShutdown())
