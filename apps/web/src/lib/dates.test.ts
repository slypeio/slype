import { describe, expect, it } from "bun:test"
import { formatFullDate, formatShortDate } from "~/lib/dates"

const NOW = new Date("2026-11-06T12:00:00.000Z")

function ago(milliseconds: number) {
  return new Date(NOW.getTime() - milliseconds)
}

describe("formatShortDate", () => {
  it("should say now within a minute", () => {
    expect(formatShortDate(ago(30_000), NOW, "UTC")).toBe("now")
  })

  it("should say now for a clock slightly ahead", () => {
    expect(formatShortDate(ago(-5000), NOW, "UTC")).toBe("now")
  })

  it("should count minutes and hours within a day", () => {
    expect(formatShortDate(ago(5 * 60_000), NOW, "UTC")).toBe("5m")
    expect(formatShortDate(ago(3 * 3_600_000), NOW, "UTC")).toBe("3h")
  })

  it("should print the day after a day", () => {
    expect(formatShortDate(ago(26 * 3_600_000), NOW, "UTC")).toBe("Nov 5")
    expect(formatShortDate("2026-01-15T08:00:00.000Z", NOW, "UTC")).toBe("Jan 15")
  })

  it("should add the year outside the current one", () => {
    expect(formatShortDate("2025-10-12T08:00:00.000Z", NOW, "UTC")).toBe("Oct 12, 2025")
  })

  it("should read the day on the reader's clock", () => {
    expect(formatShortDate("2026-10-12T23:30:00.000Z", NOW, "Europe/Warsaw")).toBe("Oct 13")
  })
})

describe("formatFullDate", () => {
  it("should print the date and a 24-hour time on the reader's clock", () => {
    expect(formatFullDate(NOW, "UTC")).toBe("November 6, 2026 at 12:00")
    expect(formatFullDate(NOW, "Europe/Warsaw")).toBe("November 6, 2026 at 13:00")
  })
})
