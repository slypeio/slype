import { describe, expect, it } from "bun:test"
import { formatShortDate } from "~/lib/dates"

describe("formatShortDate", () => {
  it("should print the day with its year", () => {
    expect(formatShortDate("2026-11-06T11:59:30.000Z", "UTC")).toBe("Nov 6, 2026")
    expect(formatShortDate("2025-10-12T08:00:00.000Z", "UTC")).toBe("Oct 12, 2025")
  })

  it("should read the day on the reader's clock", () => {
    expect(formatShortDate("2026-10-12T23:30:00.000Z", "Europe/Warsaw")).toBe("Oct 13, 2026")
  })
})
