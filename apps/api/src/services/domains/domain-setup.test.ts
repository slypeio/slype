import { describe, expect, it, spyOn } from "bun:test"
import { caddyDomainSetup } from "./caddy-setup"
import { createDomainSetup } from "./domain-setup"

describe("createDomainSetup", () => {
  it("should use Caddy when no Cloudflare setting is present", () => {
    expect(createDomainSetup({})).toBe(caddyDomainSetup)
  })

  it("should use Cloudflare for SaaS when all three settings are present", () => {
    const setup = createDomainSetup({
      apiToken: "token",
      zoneId: "zone",
      cnameTarget: "cname.slype.link",
    })

    expect(setup).not.toBe(caddyDomainSetup)
    expect(setup.findRoutingRecord("go.acme.com")?.value).toBe("cname.slype.link")
  })

  it("should warn and use Caddy when only some settings are present", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {})

    const setup = createDomainSetup({ apiToken: "token" })
    const warnings = warn.mock.calls.length
    warn.mockRestore()

    expect(setup).toBe(caddyDomainSetup)
    expect(warnings).toBe(1)
  })
})
