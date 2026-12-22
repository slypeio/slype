import { describe, expect, it } from "bun:test"
import { findCheckMessage, getDomainStatus, getRoutingStatus } from "~/lib/domains"

describe("getDomainStatus", () => {
  it.each([
    [
      { verificationStatus: "verified", isDnsLost: false },
      { label: "Verified", tone: "success" },
    ],
    [
      { verificationStatus: "pending", isDnsLost: false },
      { label: "Pending", tone: "warning" },
    ],
    [
      { verificationStatus: "pending", isDnsLost: true },
      { label: "DNS record lost", tone: "danger" },
    ],
  ] as const)("should show %j as %j", (domain, status) => {
    expect(getDomainStatus(domain)).toEqual(status)
  })
})

describe("getRoutingStatus", () => {
  it.each([
    ["verified", { label: "Active", tone: "success" }],
    ["pending", { label: "Pending", tone: "warning" }],
    [null, { label: "Not started", tone: "neutral" }],
  ] as const)("should show %p as %j", (status, badge) => {
    expect(getRoutingStatus(status)).toEqual(badge)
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
