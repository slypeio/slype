import { databaseUrl, db } from "@slype/database"
import { createApp } from "./app"
import { env } from "./env"
import { createJobs } from "./jobs/registry"
import { createAuth } from "./lib/auth"
import { createServerFetch } from "./lib/host-routing"
import { createJobRunner } from "./lib/job-runner"
import { createShutdown } from "./lib/shutdown"
import { createAnalytics, findHighseatCredentials } from "./services/analytics/client"
import { cloudflareKv } from "./services/cloudflare/config"
import { createDashboardFiles } from "./services/dashboard"
import { createDnsResolver } from "./services/domains/dns"
import { createDomainSetup } from "./services/domains/domain-setup"
import { applySharedDomains } from "./services/domains/shared-domains"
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
// A failure only leaves the shared domains as they were, so the server still starts.
await applySharedDomains(db, {
  hostnames: env.SHARED_DOMAINS,
  dashboardHostname,
  invalidateDomain: hostname => domains.invalidateDomain(hostname),
}).catch((error: unknown) => {
  console.error("Could not apply SHARED_DOMAINS", error)
})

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

const jobs = createJobRunner({
  connectionString: databaseUrl,
  jobs: createJobs({ db, domains, analytics, kv: cloudflareKv }),
})

// Without its jobs the install would stop checking domains, so a runner that cannot start, even
// after retries, stops the process for its supervisor to restart.
jobs.start().catch((error: unknown) => {
  console.error("Could not start the job runner", error)
  process.exit(1)
})

const shutDown = createShutdown({ server, backgroundTasks, clickStorage, analytics, jobs })

async function exitAfterShutdown() {
  await shutDown()
  process.exit(0)
}

process.once("SIGINT", () => void exitAfterShutdown())
process.once("SIGTERM", () => void exitAfterShutdown())
