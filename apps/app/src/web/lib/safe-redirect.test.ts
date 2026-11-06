import { describe, expect, it } from "bun:test"
import { getSafeRedirect, getSignInUrl } from "~/web/lib/safe-redirect"

describe("getSafeRedirect", () => {
  it("should keep a path with its query and hash", () => {
    expect(getSafeRedirect("/links?tag=docs#top")).toBe("/links?tag=docs#top")
  })

  it("should fall back to home with no value", () => {
    expect(getSafeRedirect(undefined)).toBe("/")
  })

  it("should reject a full URL", () => {
    expect(getSafeRedirect("https://evil.example/links")).toBe("/")
  })

  it("should reject a protocol-relative URL", () => {
    expect(getSafeRedirect("//evil.example/links")).toBe("/")
  })

  it("should reject a backslash URL that browsers read as protocol-relative", () => {
    expect(getSafeRedirect("/\\evil.example/links")).toBe("/")
  })

  it("should reject a path that turns protocol-relative once its dot segments collapse", () => {
    expect(getSafeRedirect("/.//evil.example")).toBe("/")
    expect(getSafeRedirect("/..//evil.example")).toBe("/")
    expect(getSafeRedirect("/./\\evil.example")).toBe("/")
  })
})

describe("getSignInUrl", () => {
  it("should carry the path with its query in the redirect value", () => {
    expect(getSignInUrl("/links?tag=docs")).toBe("/sign-in?redirect=%2Flinks%3Ftag%3Ddocs")
  })

  it("should leave the redirect value out for home", () => {
    expect(getSignInUrl("/")).toBe("/sign-in")
  })
})
