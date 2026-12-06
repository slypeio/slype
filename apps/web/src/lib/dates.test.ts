import { describe, expect, it } from "bun:test"
import { formatShortDate } from "~/lib/dates"

const NOW = new Date("2026-11-06T12:00:00.000Z")

function ago(milliseconds: number) {
  return new Date(NOW.getTime() - milliseconds)
}

describe("formatShortDate", () => {
  it("should print the day for a moment earlier today", () => {
    expect(formatShortDate(ago(30_000), NOW, "UTC")).toBe("Nov 6")
    expect(formatShortDate(ago(3 * 3_600_000), NOW, "UTC")).toBe("Nov 6")
  })

  it("should print the day for a clock slightly ahead", () => {
    expect(formatShortDate(ago(-5000), NOW, "UTC")).toBe("Nov 6")
  })

  it("should print the day for an earlier day", () => {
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
