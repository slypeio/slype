import { describe, expect, it } from "bun:test"
import { findInviteToken, getSafeRedirect, getSignInUrl } from "~/lib/safe-redirect"

describe("getSafeRedirect", () => {
  it("should keep a path with its query and hash", () => {
    expect(getSafeRedirect("/links?tag=docs#top")).toBe("/links?tag=docs#top")
  })

  it.each([
    undefined,
    "https://evil.example/links",
    "//evil.example/links",
    "/\\evil.example/links",
    "/.//evil.example",
    "/..//evil.example",
    "/./\\evil.example",
  ])("should fall back to home for %p", redirect => {
    expect(getSafeRedirect(redirect)).toBe("/")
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

describe("findInviteToken", () => {
  it("should read the token from an invite page path", () => {
    expect(findInviteToken("/invite/eyJpZCI6IjEifQ.c2ln-_")).toBe("eyJpZCI6IjEifQ.c2ln-_")
  })

  it("should find nothing in another path", () => {
    expect(findInviteToken("/links")).toBeUndefined()
    expect(findInviteToken(undefined)).toBeUndefined()
  })

  it("should find nothing in an invite path on another site", () => {
    expect(findInviteToken("//evil.example/invite/abc")).toBeUndefined()
  })
})
