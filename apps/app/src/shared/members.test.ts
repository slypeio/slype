import { describe, expect, it } from "bun:test"
import { canManageMember, getGrantableRoles, hasRole } from "~/shared/members"

describe("hasRole", () => {
  it("should accept the same role and any higher one", () => {
    expect(hasRole("admin", "admin")).toBe(true)
    expect(hasRole("owner", "admin")).toBe(true)
  })

  it("should refuse a lower role", () => {
    expect(hasRole("member", "admin")).toBe(false)
  })
})

describe("getGrantableRoles", () => {
  it("should let an owner grant every role", () => {
    expect(getGrantableRoles("owner")).toEqual(["owner", "admin", "member"])
  })

  it("should stop an admin from granting owner", () => {
    expect(getGrantableRoles("admin")).toEqual(["admin", "member"])
  })

  it("should let a member grant nothing", () => {
    expect(getGrantableRoles("member")).toEqual([])
  })
})

describe("canManageMember", () => {
  it("should let an owner manage another owner", () => {
    expect(canManageMember("owner", "owner")).toBe(true)
  })

  it("should let an admin manage an admin and a member", () => {
    expect(canManageMember("admin", "admin")).toBe(true)
    expect(canManageMember("admin", "member")).toBe(true)
  })

  it("should stop an admin from managing an owner", () => {
    expect(canManageMember("admin", "owner")).toBe(false)
  })

  it("should stop a member from managing anyone", () => {
    expect(canManageMember("member", "member")).toBe(false)
  })
})
