import { describe, expect, it } from "bun:test"
import { getZoneDayKey, timeZoneSchema } from "./time-zone"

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

describe("getZoneDayKey", () => {
  const instant = new Date("2026-11-06T23:30:00.000Z")

  it("should give the day in the zone", () => {
    expect(getZoneDayKey(instant, "UTC")).toBe("2026-11-06")
    expect(getZoneDayKey(instant, "Europe/Warsaw")).toBe("2026-11-07")
    expect(getZoneDayKey(instant, "Pacific/Honolulu")).toBe("2026-11-06")
  })

  it("should pad the month and day", () => {
    expect(getZoneDayKey(new Date("2026-01-05T12:00:00.000Z"), "UTC")).toBe("2026-01-05")
  })
})
