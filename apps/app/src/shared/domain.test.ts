import { describe, expect, it } from "bun:test"
import { optionalDomainUrlSchema } from "~/shared/domain"

describe("optionalDomainUrlSchema", () => {
  it("should keep a full URL", () => {
    expect(optionalDomainUrlSchema.parse(" https://acme.com/home ")).toBe("https://acme.com/home")
  })

  it("should turn an empty field into null", () => {
    expect(optionalDomainUrlSchema.parse("  ")).toBeNull()
  })

  it("should refuse text that is not a web URL", () => {
    expect(optionalDomainUrlSchema.safeParse("acme.com").success).toBe(false)
    expect(optionalDomainUrlSchema.safeParse("ftp://acme.com").success).toBe(false)
  })
})
