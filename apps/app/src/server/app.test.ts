import { describe, expect, it } from "bun:test"
import { app } from "~/server/app"

describe("GET /api/health", () => {
  it("answers 200 with an ok status", async () => {
    const response = await app.request("/api/health")

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: "ok" })
  })
})

describe("unknown routes", () => {
  it("answers 404", async () => {
    const response = await app.request("/api/missing")

    expect(response.status).toBe(404)
  })
})
