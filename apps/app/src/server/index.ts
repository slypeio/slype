import { app } from "~/server/app"
import { API_PORT } from "~/server/env"

const server = Bun.serve({ port: API_PORT, fetch: app.fetch })

console.log(`API listening on ${server.url}`)
