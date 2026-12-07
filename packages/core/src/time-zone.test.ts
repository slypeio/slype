import { describe, expect, it } from "bun:test"
import { timeZoneSchema } from "./time-zone"

describe("timeZoneSchema", () => {
  it("should keep a zone name", () => {
    expect(timeZoneSchema.parse("Europe/Warsaw")).toBe("Europe/Warsaw")
    expect(timeZoneSchema.parse("UTC")).toBe("UTC")
  })

  it("should store the canonical spelling", () => {
    expect(timeZoneSchema.parse(" america/new_york ")).toBe("America/New_York")
  })

  it("should refuse a bare offset, which Postgres reads with the opposite sign", () => {
    expect(timeZoneSchema.safeParse("+01:00").success).toBe(false)
  })

  it.each(["", "Mars/Olympus", "Europe/Warsaw'"])("should refuse %p", value => {
    expect(timeZoneSchema.safeParse(value).success).toBe(false)
  })
})
