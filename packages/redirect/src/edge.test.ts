import { describe, expect, it } from "bun:test"
import { foldCase, getDomainKey, getLinkKey } from "./edge"

describe("foldCase", () => {
  it("should lowercase ASCII letters", () => {
    expect(foldCase("Launch-2026")).toBe("launch-2026")
  })

  it("should keep the case of every other letter, as citext does under the C locale", () => {
    expect(foldCase("Żółw")).toBe("Żółw")
    expect(foldCase("ŻÓŁW")).toBe("ŻÓŁw")
  })
})

describe("getLinkKey", () => {
  it("should give the same key for slugs that differ only in ASCII case", async () => {
    expect(await getLinkKey("GO.acme.com", "Launch")).toBe("go.acme.com/launch")
    expect(await getLinkKey("go.acme.com", "LAUNCH")).toBe("go.acme.com/launch")
  })

  it("should give two keys for slugs that Postgres may keep apart", async () => {
    const upper = await getLinkKey("slype.link", "Żółw")
    const lower = await getLinkKey("slype.link", "żółw")

    expect(upper).not.toBe(lower)
  })

  it("should hash a key that would pass KV's 512-byte limit", async () => {
    const key = await getLinkKey("go.acme.com", "ż".repeat(255))

    expect(key).toMatch(/^go\.acme\.com\/#[0-9a-f]{64}$/)
  })

  it("should hash a slug that starts with #, so a hash cannot be asked for directly", async () => {
    const hashed = await getLinkKey("go.acme.com", "ż".repeat(255))
    const asked = await getLinkKey("go.acme.com", hashed.slice("go.acme.com/".length))

    expect(asked).not.toBe(hashed)
    expect(asked).toMatch(/^go\.acme\.com\/#[0-9a-f]{64}$/)
  })
})

describe("getDomainKey", () => {
  it("should fold the hostname's case", () => {
    expect(getDomainKey("Go.Acme.com")).toBe("go.acme.com")
  })
})
