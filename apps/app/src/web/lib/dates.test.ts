import { describe, expect, it } from "bun:test"
import { formatExactAgo, formatRelativeDate, getDateStamps } from "~/web/lib/dates"

const NOW = new Date("2026-11-06T12:00:00.000Z")

function ago(milliseconds: number) {
  return new Date(NOW.getTime() - milliseconds)
}

describe("formatRelativeDate", () => {
  it("should call the last minute just now", () => {
    expect(formatRelativeDate(ago(30_000), NOW)).toBe("just now")
  })

  it("should treat a date ahead of the clock as just now", () => {
    expect(formatRelativeDate(ago(-5000), NOW)).toBe("just now")
  })

  it("should use minutes, then hours", () => {
    expect(formatRelativeDate(ago(5 * 60_000), NOW)).toBe("5 minutes ago")
    expect(formatRelativeDate(ago(3 * 3_600_000), NOW)).toBe("3 hours ago")
  })

  it("should use words for one day", () => {
    expect(formatRelativeDate(ago(26 * 3_600_000), NOW)).toBe("yesterday")
  })

  it("should use days, then months, then years", () => {
    expect(formatRelativeDate(ago(12 * 86_400_000), NOW)).toBe("12 days ago")
    expect(formatRelativeDate(ago(70 * 86_400_000), NOW)).toBe("2 months ago")
    expect(formatRelativeDate(ago(800 * 86_400_000), NOW)).toBe("2 years ago")
  })

  it("should accept the ISO string a JSON answer carries", () => {
    expect(formatRelativeDate("2026-11-06T11:00:00.000Z", NOW)).toBe("1 hour ago")
  })
})

describe("formatExactAgo", () => {
  it("should call the last minute just now", () => {
    expect(formatExactAgo(ago(30_000), NOW)).toBe("just now")
  })

  it("should spell the two largest units", () => {
    expect(formatExactAgo(ago(35 * 86_400_000 + 2 * 3_600_000 + 60_000), NOW)).toBe(
      "35 days, 2 hours ago",
    )
  })

  it("should leave out a unit of zero and use the singular", () => {
    expect(formatExactAgo(ago(86_400_000 + 60_000), NOW)).toBe("1 day, 1 minute ago")
  })
})

describe("getDateStamps", () => {
  it("should list UTC and the reader's clock", () => {
    const stamps = getDateStamps(NOW, "Europe/Warsaw")

    expect(stamps.map(stamp => stamp.label)).toEqual(["UTC", "GMT+1"])
    expect(stamps[0]?.date).toBe("November 6, 2026")
    expect(stamps[0]?.clock).toBe("12:00:00 PM")
    expect(stamps[1]?.clock).toBe("1:00:00 PM")
  })

  it("should list one row for a reader on UTC", () => {
    expect(getDateStamps(NOW, "UTC")).toHaveLength(1)
  })
})
