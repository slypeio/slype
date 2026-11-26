import { db } from "@slype/database"
import { HOUR_MS } from "@underpin/utils"
import { createApp } from "./app"
import { env } from "./env"
import { createDomainChecker, startDomainChecks } from "./jobs/domain-checker"
import { createKvSync, startKvSync } from "./jobs/kv-sync"
import { startOutboxPurge } from "./jobs/outbox-purge"
import { createSetupReconciler } from "./jobs/setup-reconciler"
import { createAuth } from "./lib/auth"
import { createServerFetch } from "./lib/host-routing"
import { createShutdown } from "./lib/shutdown"
import { createAnalytics, findHighseatCredentials } from "./services/analytics/client"
import { cloudflareKv } from "./services/cloudflare/config"
import { createDashboardFiles } from "./services/dashboard"
import { createDnsResolver } from "./services/domains/dns"
import { createDomainSetup } from "./services/domains/domain-setup"
import type { DomainServices } from "./services/domains/verification"
import { createFaviconService } from "./services/favicons"
import { backgroundTasks, clickStorage, handleRedirect, linkLookup } from "./services/redirect"

const dashboardHostname = new URL(env.BETTER_AUTH_URL).hostname
const analytics = createAnalytics({
  credentials: findHighseatCredentials(env),
  hostname: dashboardHostname,
  findWorkspaceOwnerId: async workspaceId => {
    const owner = await db.membership.findFirst({
      where: { workspaceId, role: "owner" },
      orderBy: { createdAt: "asc" },
      select: { userId: true },
    })

    return owner?.userId
  },
})
const auth = createAuth({
  db,
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  signUpMode: env.SIGN_UP,
  trustedProxies: env.TRUSTED_PROXIES,
  analytics,
})
const domains: DomainServices = {
  resolver: createDnsResolver(),
  setup: createDomainSetup({
    apiToken: env.CLOUDFLARE_SAAS_API_TOKEN,
    zoneId: env.CLOUDFLARE_SAAS_ZONE_ID,
    cnameTarget: env.CLOUDFLARE_SAAS_CNAME_TARGET,
  }),
  invalidateDomain: hostname => linkLookup.invalidateDomain(hostname),
  dashboardHostname,
}
const favicons = createFaviconService()
const dashboard = env.DASHBOARD_PATH ? createDashboardFiles(env.DASHBOARD_PATH) : undefined
const app = createApp({
  db,
  auth,
  linkLookup,
  domains,
  dubFetch: fetch,
  signUpMode: env.SIGN_UP,
  analytics,
  favicons,
  edgeSecret: env.EDGE_API_SECRET,
  dashboard,
})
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

startDomainChecks(createDomainChecker({ db, domains, analytics }))
startDomainChecks(createSetupReconciler({ db, domains }), HOUR_MS)

const kvSync = cloudflareKv && startKvSync(createKvSync({ db, kv: cloudflareKv }))

startOutboxPurge(db, { isSyncOn: cloudflareKv !== undefined })

const shutDown = createShutdown({ server, backgroundTasks, clickStorage, analytics })

async function exitAfterShutdown() {
  kvSync?.stop()
  await shutDown()
  process.exit(0)
}

process.once("SIGINT", () => void exitAfterShutdown())
process.once("SIGTERM", () => void exitAfterShutdown())
