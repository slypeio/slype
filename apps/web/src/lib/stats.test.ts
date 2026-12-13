import { describe, expect, it } from "bun:test"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router"
import {
  findEmptyChart,
  formatChartDay,
  formatCompactCount,
  formatExactCount,
  formatShare,
  formatTooltipDay,
  getChartLabel,
  getChartNote,
  getChartPoints,
  getCountryName,
  getDayRange,
  getDeviceName,
  getLifetimeHint,
  getReferrerName,
  parseStatsSearch,
} from "~/lib/stats"

/** Loads a URL through a real router, because the router merges a validator's result over the raw search. */
function getRouteSearch(href: string) {
  const rootRoute = createRootRoute()
  const statsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/stats",
    validateSearch: parseStatsSearch,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([statsRoute]),
    history: createMemoryHistory({ initialEntries: [href] }),
  })

  const { pathname, search } = router.parseLocation(router.history.location)
  const matches = router.matchRoutes(pathname, search)

  return matches.at(-1)?.search as Record<string, unknown>
}

describe("parseStatsSearch", () => {
  it("should keep a range the picker offers", () => {
    expect(parseStatsSearch({ days: 90 })).toStrictEqual({ days: 90 })
    expect(parseStatsSearch({ days: 366 })).toStrictEqual({ days: 366 })
  })

  it("should clear the default range", () => {
    expect(parseStatsSearch({ days: 30 })).toStrictEqual({ days: undefined })
  })

  it("should always return the key, so the router cannot keep the raw value", () => {
    expect(parseStatsSearch({ days: "abc" })).toStrictEqual({ days: undefined })
    expect(parseStatsSearch({})).toStrictEqual({ days: undefined })
  })
})

describe("stats search in the router", () => {
  it("should keep a range the picker offers", () => {
    const search = getRouteSearch("/stats?days=90")

    expect(search.days).toBe(90)
  })

  it.each(["abc", "1000", "0", "-1", "null", "8", "1e2", "30"])(
    "should remove days=%s from the search",
    days => {
      const search = getRouteSearch(`/stats?days=${days}`)

      expect(search.days).toBeUndefined()
    },
  )
})

describe("getDayRange", () => {
  const now = new Date("2026-11-06T23:30:00.000Z")

  it("should default to 30 days ending today", () => {
    expect(getDayRange("UTC", undefined, now)).toEqual({ from: "2026-10-08", to: "2026-11-06" })
  })

  it("should reach back to the same date a year ago at 366 days", () => {
    expect(getDayRange("UTC", 366, now)).toEqual({ from: "2025-11-06", to: "2026-11-06" })
  })

  it("should end on today in the workspace's zone", () => {
    expect(getDayRange("Europe/Warsaw", 7, now).to).toBe("2026-11-07")
    expect(getDayRange("America/New_York", 7, now).to).toBe("2026-11-06")
  })
})

describe("getChartPoints", () => {
  it("should place each day at UTC midnight", () => {
    const [point] = getChartPoints({
      timeline: [{ date: "2026-11-06", clicks: 4 }],
      timeZone: "Europe/Warsaw",
    })

    expect(point).toEqual({ date: new Date("2026-11-06T00:00:00.000Z"), value: 4 })
  })

  it("should mark today in the workspace's zone as still running", () => {
    // Still Nov 6 in UTC, and already Nov 7 in Warsaw.
    const now = new Date("2026-11-06T23:30:00.000Z")
    const timeline = [
      { date: "2026-11-06", clicks: 9 },
      { date: "2026-11-07", clicks: 2 },
    ]

    expect(
      getChartPoints({ timeline, timeZone: "Europe/Warsaw" }, now).map(point => point.partial),
    ).toEqual([undefined, true])
    expect(getChartPoints({ timeline, timeZone: "UTC" }, now).map(point => point.partial)).toEqual([
      true,
      undefined,
    ])
  })
})

describe("day labels", () => {
  const midnight = new Date("2026-11-06T00:00:00.000Z")

  it("should print the point's own day on the axis", () => {
    expect(formatChartDay(midnight)).toBe("Nov 6")
  })

  it("should print the point's own day in the tooltip", () => {
    expect(formatTooltipDay(midnight)).toBe("November 6, 2026")
  })
})

describe("getChartLabel", () => {
  it("should name the range and the total", () => {
    const label = getChartLabel({ clicks: 1243, from: "2026-10-08", to: "2026-11-06" })

    expect(label).toBe(
      "Clicks per day from October 8, 2026 to November 6, 2026, 1,243 clicks in total",
    )
  })

  it("should use the singular for one click", () => {
    const label = getChartLabel({ clicks: 1, from: "2026-11-06", to: "2026-11-06" })

    expect(label).toEndWith("1 click in total")
  })
})

describe("getChartNote", () => {
  const totals = { clicks: 3, lifetimeClicks: 3, importedClicks: 0 }

  it("should mention bots and the zone with no imports", () => {
    const note = getChartNote({ ...totals, timeZone: "UTC" })

    expect(note).toBe("Bots are left out, and each day starts at midnight in UTC.")
  })

  it("should print the zone with spaces", () => {
    const note = getChartNote({ ...totals, timeZone: "America/New_York" })

    expect(note).toEndWith("midnight in America/New York.")
  })

  it("should explain why imports are missing from the chart", () => {
    const note = getChartNote({
      ...totals,
      lifetimeClicks: 1203,
      importedClicks: 1200,
      timeZone: "UTC",
    })

    expect(note).toBe(
      "Imports have no dates, so the chart skips them. Bots are left out, and each day starts at midnight in UTC.",
    )
  })
})

describe("formatExactCount", () => {
  it("should group thousands", () => {
    expect(formatExactCount(182_880)).toBe("182,880")
  })

  it("should show zero", () => {
    expect(formatExactCount(0)).toBe("0")
  })
})

describe("formatCompactCount", () => {
  it("should leave a count under a thousand as it is", () => {
    expect(formatCompactCount(950)).toBe("950")
  })

  it("should shorten larger counts to one decimal", () => {
    expect(formatCompactCount(12_345)).toBe("12.3K")
    expect(formatCompactCount(1_234_567)).toBe("1.2M")
  })

  it("should drop a decimal of zero", () => {
    expect(formatCompactCount(1000)).toBe("1K")
  })
})

describe("getLifetimeHint", () => {
  it("should name the imported clicks inside the lifetime total", () => {
    expect(getLifetimeHint({ importedClicks: 1200 })).toBe("1,200 imported")
  })

  it("should say all time with no imports", () => {
    expect(getLifetimeHint({ importedClicks: 0 })).toBe("All time")
  })
})

describe("formatShare", () => {
  it("should round to a tenth of a percent", () => {
    expect(formatShare(1, 3)).toBe("33.3%")
    expect(formatShare(1, 2)).toBe("50%")
    expect(formatShare(5, 5)).toBe("100%")
  })

  it("should not round a small part down to nothing", () => {
    expect(formatShare(1, 100_000)).toBe("<0.1%")
  })

  it("should show zero as zero", () => {
    expect(formatShare(0, 10)).toBe("0%")
  })

  it("should leave the cell empty with no total", () => {
    expect(formatShare(0, 0)).toBe("")
  })
})

describe("findEmptyChart", () => {
  it("should return nothing when the range has clicks", () => {
    expect(findEmptyChart({ clicks: 1, lifetimeClicks: 1, importedClicks: 0 }, 30)).toBeUndefined()
  })

  it("should describe a new link with no clicks", () => {
    const empty = findEmptyChart({ clicks: 0, lifetimeClicks: 0, importedClicks: 0 }, 30)

    expect(empty?.title).toBe("No clicks yet")
  })

  it("should describe a link with imported clicks only", () => {
    const empty = findEmptyChart({ clicks: 0, lifetimeClicks: 500, importedClicks: 500 }, 30)

    expect(empty?.title).toBe("No dated clicks yet")
  })

  it("should point at a longer range when clicks exist outside this one", () => {
    const empty = findEmptyChart({ clicks: 0, lifetimeClicks: 502, importedClicks: 500 }, 30)

    expect(empty).toEqual({
      title: "No clicks in this range",
      description: "Pick a longer range to see earlier clicks.",
    })
  })

  it("should not offer a longer range on the longest one", () => {
    const empty = findEmptyChart({ clicks: 0, lifetimeClicks: 502, importedClicks: 500 }, 366)

    expect(empty?.description).toBe(
      "Older clicks still count toward the lifetime total, but 1 year is the longest range.",
    )
  })
})

describe("breakdown names", () => {
  it("should name a country from its code", () => {
    expect(getCountryName("PL")).toBe("Poland")
  })

  it("should fall back to the code when it is not a valid region", () => {
    expect(getCountryName("T1")).toBe("T1")
  })

  it("should call a click with no country unknown", () => {
    expect(getCountryName(null)).toBe("Unknown")
  })

  it("should capitalize a device type", () => {
    expect(getDeviceName("mobile")).toBe("Mobile")
  })

  it("should call a click with no referrer direct", () => {
    expect(getReferrerName(null)).toBe("Direct")
  })
})
