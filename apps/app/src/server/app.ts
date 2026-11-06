import { Hono } from "hono"

export const app = new Hono()

// Liveness only: the process is up and serving. It checks no dependency.
app.get("/api/health", context => {
  return context.json({ status: "ok" })
})
