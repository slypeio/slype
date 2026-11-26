import { describe, expect, it } from "bun:test"
import { parseHostname } from "./hostname"

describe("parseHostname", () => {
  it("should accept a subdomain", () => {
    expect(parseHostname("go.acme.com")).toBe("go.acme.com")
  })

  it("should accept an apex domain", () => {
    expect(parseHostname("acme.io")).toBe("acme.io")
  })

  it("should lowercase the hostname", () => {
    expect(parseHostname("Go.ACME.com")).toBe("go.acme.com")
  })

  it("should drop surrounding spaces and a trailing dot", () => {
    expect(parseHostname(" go.acme.com. ")).toBe("go.acme.com")
  })

  it("should convert an international name to punycode", () => {
    expect(parseHostname("bücher.example")).toBe("xn--bcher-kva.example")
  })

  it("should accept a name of 236 characters", () => {
    const hostname = `${"a.".repeat(116)}comm`

    expect(parseHostname(hostname)).toBe(hostname)
  })

  it.each([
    ["an empty value", ""],
    ["a single label", "localhost"],
    ["an IPv4 address", "127.0.0.1"],
    ["a shortened IPv4 address", "127.1"],
    ["an IPv6 address", "[::1]"],
    ["a wildcard", "*.acme.com"],
    ["a scheme", "https://go.acme.com"],
    ["a port", "go.acme.com:443"],
    ["a path", "go.acme.com/launch"],
    ["credentials", "user@go.acme.com"],
    ["a percent escape", "go%2eacme.com"],
    ["an inner space", "go acme.com"],
    ["a leading hyphen in a label", "-go.acme.com"],
    ["an empty label", "go..acme.com"],
    ["a label over 63 characters", `${"a".repeat(64)}.acme.com`],
    ["a name over 236 characters", `${"a.".repeat(116)}commm`],
  ])("should refuse %s", (_name, value) => {
    expect(parseHostname(value)).toBeUndefined()
  })
})
