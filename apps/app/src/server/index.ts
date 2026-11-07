import { db } from "@wend/database"
import { createApp } from "~/server/app"
import { createAuth } from "~/server/auth"
import { caddyDomainSetup } from "~/server/domains/caddy-setup"
import { createDnsResolver } from "~/server/domains/dns"
import { createDomainChecker, startDomainChecks } from "~/server/domains/domain-checker"
import type { DomainServices } from "~/server/domains/verification"
import { env } from "~/server/env"
import { createFaviconService } from "~/server/favicons"
import { createServerFetch } from "~/server/host-routing"
import { backgroundTasks, clickStorage, handleRedirect, linkLookup } from "~/server/redirect"
import { createShutdown } from "~/server/shutdown"

const auth = createAuth({
  db,
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  trustedProxies: env.TRUSTED_PROXIES,
})
const dashboardHostname = new URL(env.BETTER_AUTH_URL).hostname
const domains: DomainServices = {
  resolver: createDnsResolver(),
  setup: caddyDomainSetup,
  invalidateDomain: hostname => linkLookup.invalidateDomain(hostname),
  dashboardHostname,
}
const favicons = createFaviconService()
const app = createApp({ db, auth, linkLookup, domains, dubFetch: fetch, favicons })
const server = Bun.serve({
  port: env.API_PORT,
  fetch: createServerFetch({
    dashboardHostname,
    app,
    handleRedirect,
    trustedProxies: env.TRUSTED_PROXIES,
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
