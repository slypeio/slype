import { db } from "@wend/database"
import { getRequestHostname } from "@wend/redirect"
import { createApp } from "~/server/app"
import { createAuth } from "~/server/auth"
import { createFetch } from "~/server/client-ip"
import { API_PORT, BETTER_AUTH_SECRET, BETTER_AUTH_URL, TRUSTED_PROXIES } from "~/server/env"
import { createHostRouter } from "~/server/host-routing"
import { clickStorage, handleRedirect } from "~/server/redirect"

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
const app = createApp({ db, auth })
const server = Bun.serve({
  port: API_PORT,
  fetch: createHostRouter({
    dashboardHostname: new URL(BETTER_AUTH_URL).hostname,
    getHostname: getRequestHostname,
    handleApp: createFetch(app, TRUSTED_PROXIES),
    handleRedirect: request => handleRedirect(request),
  }),
})

console.log(`API listening on ${server.url}`)

// Buffered clicks live in memory, so they are saved before the process exits.
async function shutDown() {
  await server.stop()
  await clickStorage.close()
  process.exit(0)
}

process.once("SIGINT", () => void shutDown())
process.once("SIGTERM", () => void shutDown())
