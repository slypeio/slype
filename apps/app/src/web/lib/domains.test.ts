import { describe, expect, it } from "bun:test"
import {
  findCheckMessage,
  getDomainStatus,
  getKeyLimitLabel,
  isHostnameConfirmed,
} from "~/web/lib/domains"

describe("getDomainStatus", () => {
  it("should show a verified domain as verified", () => {
    expect(getDomainStatus({ verificationStatus: "verified", isDnsLost: false })).toEqual({
      label: "Verified",
      tone: "success",
    })
  })

  it("should show a new domain as pending", () => {
    expect(getDomainStatus({ verificationStatus: "pending", isDnsLost: false })).toEqual({
      label: "Pending",
      tone: "warning",
    })
  })

  it("should warn when a verified domain lost its record", () => {
    expect(getDomainStatus({ verificationStatus: "pending", isDnsLost: true })).toEqual({
      label: "DNS record lost",
      tone: "danger",
    })
  })
})

describe("findCheckMessage", () => {
  it("should say nothing once the record is found", () => {
    expect(findCheckMessage("found")).toBeUndefined()
  })

  it("should tell a missing record from a failed lookup", () => {
    expect(findCheckMessage("missing")).toContain("can't find")
    expect(findCheckMessage("unknown")).toContain("lookup failed")
  })
})

describe("isHostnameConfirmed", () => {
  it("should accept the hostname in any case and with stray spaces", () => {
    expect(isHostnameConfirmed(" GO.acme.com ", "go.acme.com")).toBe(true)
  })

  it("should refuse another hostname", () => {
    expect(isHostnameConfirmed("go.acme.co", "go.acme.com")).toBe(false)
  })

  it("should refuse an empty field", () => {
    expect(isHostnameConfirmed("", "go.acme.com")).toBe(false)
  })
})

describe("getKeyLimitLabel", () => {
  const domains = [{ id: "domain-1", hostname: "go.acme.com" }]

  it("should show a key with no limit as all domains", () => {
    expect(getKeyLimitLabel(null, domains)).toBe("All domains")
  })

  it("should name the domain a key is limited to", () => {
    expect(getKeyLimitLabel("domain-1", domains)).toBe("go.acme.com")
  })

  it("should never show a limited key as all domains when its domain is unknown", () => {
    expect(getKeyLimitLabel("domain-2", domains)).toBe("One domain")
  })
})
