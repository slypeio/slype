import { describe, expect, it, mock } from "bun:test"
import { createLookupCache } from "./lookup-cache"

function createCache(overrides?: Partial<Parameters<typeof createLookupCache>[0]>) {
  return createLookupCache<string>({
    maxEntries: 100,
    ttlMs: 60_000,
    missTtlMs: 60_000,
    loadTimeoutMs: 1000,
    ...overrides,
  })
}

describe("createLookupCache", () => {
  describe("happy paths", () => {
    it("should load a value once while it is fresh", async () => {
      const cache = createCache()
      const load = mock(() => Promise.resolve("https://acme.com/"))

      await cache.get("launch", load)
      const value = await cache.get("launch", load)

      expect(value).toBe("https://acme.com/")
      expect(load).toHaveBeenCalledTimes(1)
    })

    it("should cache a miss", async () => {
      const cache = createCache()
      const load = mock(() => Promise.resolve(null))

      await cache.get("missing", load)
      await cache.get("missing", load)

      expect(load).toHaveBeenCalledTimes(1)
    })

    it("should load again after an invalidation", async () => {
      const cache = createCache()
      const load = mock(() => Promise.resolve("https://acme.com/"))

      await cache.get("launch", load)
      cache.invalidate("launch")
      await cache.get("launch", load)

      expect(load).toHaveBeenCalledTimes(2)
    })
  })

  describe("expiry", () => {
    it("should load again after the value expires", async () => {
      const cache = createCache({ ttlMs: 0 })
      const load = mock(() => Promise.resolve("https://acme.com/"))

      await cache.get("launch", load)
      await Bun.sleep(1)
      await cache.get("launch", load)

      expect(load).toHaveBeenCalledTimes(2)
    })

    it("should expire a miss on its own timer", async () => {
      const cache = createCache({ missTtlMs: 0 })
      const load = mock(() => Promise.resolve(null))

      await cache.get("missing", load)
      await Bun.sleep(1)
      await cache.get("missing", load)

      expect(load).toHaveBeenCalledTimes(2)
    })
  })

  describe("failed loads", () => {
    it("should answer with an expired value when the load fails", async () => {
      const cache = createCache({ ttlMs: 0 })

      await cache.get("launch", () => Promise.resolve("https://acme.com/"))
      await Bun.sleep(1)
      const value = await cache.get("launch", () => Promise.reject(new Error("Database down")))

      expect(value).toBe("https://acme.com/")
    })

    it("should answer with an expired value when the load hangs", async () => {
      const cache = createCache({ ttlMs: 0, loadTimeoutMs: 10 })

      await cache.get("launch", () => Promise.resolve("https://acme.com/"))
      await Bun.sleep(1)
      const value = await cache.get("launch", () => new Promise(() => {}))

      expect(value).toBe("https://acme.com/")
    })

    it("should reject when the load hangs and it holds no value", async () => {
      const cache = createCache({ loadTimeoutMs: 10 })

      const error = await cache
        .get("launch", () => new Promise(() => {}))
        .catch((error: unknown) => error)

      expect(error).toMatchObject({ message: "The lookup took more than 10 ms" })
    })

    it("should rethrow when it holds no value", async () => {
      const cache = createCache()

      const error = await cache
        .get("launch", () => Promise.reject(new Error("Database down")))
        .catch((error: unknown) => error)

      expect(error).toMatchObject({ message: "Database down" })
    })

    it("should rethrow rather than answer with an expired miss", async () => {
      const cache = createCache({ missTtlMs: 0 })

      await cache.get("missing", () => Promise.resolve(null))
      await Bun.sleep(1)
      const error = await cache
        .get("missing", () => Promise.reject(new Error("Database down")))
        .catch((error: unknown) => error)

      expect(error).toMatchObject({ message: "Database down" })
    })
  })

  describe("edge cases", () => {
    it("should evict the least recently used entry when full", async () => {
      const cache = createCache({ maxEntries: 2 })
      const load = mock(() => Promise.resolve("https://acme.com/"))

      await cache.get("first", load)
      await cache.get("second", load)
      await cache.get("first", load)
      await cache.get("third", load)
      await cache.get("first", load)
      await cache.get("second", load)

      expect(load).toHaveBeenCalledTimes(4)
    })

    it("should not cache a load that overlaps an invalidation", async () => {
      const cache = createCache()
      const { promise, resolve } = Promise.withResolvers<string>()

      const staleRead = cache.get("launch", () => promise)
      cache.invalidate("launch")
      resolve("https://acme.com/old")
      await staleRead

      const value = await cache.get("launch", () => Promise.resolve("https://acme.com/new"))

      expect(value).toBe("https://acme.com/new")
    })
  })
})
