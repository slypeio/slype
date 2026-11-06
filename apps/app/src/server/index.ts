import { db } from "@wend/database"
import { createApp } from "~/server/app"
import { createAuth } from "~/server/auth"
import { API_PORT, BETTER_AUTH_SECRET, BETTER_AUTH_URL, TRUSTED_PROXIES } from "~/server/env"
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
const app = createApp({ db, auth, linkLookup })
const server = Bun.serve({
  port: API_PORT,
  fetch: createServerFetch({
    dashboardHostname: new URL(BETTER_AUTH_URL).hostname,
    app,
    handleRedirect,
    trustedProxies: TRUSTED_PROXIES,
  }),
})

console.log(`API listening on ${server.url}`)

const shutDown = createShutdown({ server, backgroundTasks, clickStorage })

async function exitAfterShutdown() {
  await shutDown()
  process.exit(0)
}

process.once("SIGINT", () => void exitAfterShutdown())
process.once("SIGTERM", () => void exitAfterShutdown())
