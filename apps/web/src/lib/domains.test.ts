import { describe, expect, it } from "bun:test"
import { findCheckMessage, getDomainStatus, getRoutingStatus } from "~/lib/domains"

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

describe("getRoutingStatus", () => {
  it("should show a hostname the TLS server serves as active", () => {
    expect(getRoutingStatus("verified")).toEqual({ label: "Active", tone: "success" })
  })

  it("should show a hostname the TLS server is still validating as pending", () => {
    expect(getRoutingStatus("pending")).toEqual({ label: "Pending", tone: "warning" })
  })

  it("should show an unverified domain as not started", () => {
    expect(getRoutingStatus(null)).toEqual({ label: "Not started", tone: "neutral" })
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
