import { describe, expect, it } from "bun:test"
import { findDestinationHostname, getFaviconUrl, getHostnameLetter } from "~/web/lib/favicons"

describe("getFaviconUrl", () => {
  it("should stay on the dashboard's own origin", () => {
    expect(getFaviconUrl("github.com")).toBe("/api/favicon?hostname=github.com")
  })

  it("should escape a value that could break out of the query", () => {
    expect(getFaviconUrl("a&b=c")).toBe("/api/favicon?hostname=a%26b%3Dc")
  })
})

describe("findDestinationHostname", () => {
  it("should read the hostname of a URL", () => {
    expect(findDestinationHostname("https://www.github.com/acme?x=1")).toBe("www.github.com")
  })

  it("should return nothing for a value that is not a URL", () => {
    expect(findDestinationHostname("not a url")).toBeUndefined()
  })
})

describe("getHostnameLetter", () => {
  it("should use the first letter of the name", () => {
    expect(getHostnameLetter("github.com")).toBe("G")
  })

  it("should skip a leading www", () => {
    expect(getHostnameLetter("www.linkedin.com")).toBe("L")
  })
})
