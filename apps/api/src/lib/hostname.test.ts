import { describe, expect, it } from "bun:test"
import { parseHostname } from "./hostname"

describe("parseHostname", () => {
  it.each([
    ["go.acme.com", "go.acme.com"],
    ["acme.io", "acme.io"],
    ["Go.ACME.com", "go.acme.com"],
    [" go.acme.com. ", "go.acme.com"],
    ["bücher.example", "xn--bcher-kva.example"],
  ])("should normalize %p to %s", (hostname, expected) => {
    expect(parseHostname(hostname)).toBe(expected)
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
