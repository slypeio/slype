import { db } from "@wend/database"
import { createApp } from "~/server/app"
import { createAuth } from "~/server/auth"
import { API_PORT, BETTER_AUTH_SECRET, BETTER_AUTH_URL } from "~/server/env"

if (!BETTER_AUTH_SECRET) {
  throw new Error("BETTER_AUTH_SECRET is not set. Generate one with `openssl rand -base64 32`.")
}

if (!BETTER_AUTH_URL) {
  throw new Error("BETTER_AUTH_URL is not set. Use the address the dashboard is served from.")
}

const auth = createAuth({ db, secret: BETTER_AUTH_SECRET, baseURL: BETTER_AUTH_URL })
const app = createApp({ db, auth })
const server = Bun.serve({ port: API_PORT, fetch: app.fetch })

console.log(`API listening on ${server.url}`)
