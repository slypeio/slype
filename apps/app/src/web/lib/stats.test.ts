import { describe, expect, it } from "bun:test"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router"
import {
  formatChartDay,
  formatTooltipDay,
  getChartLabel,
  getChartNote,
  getChartPoints,
  getCountryName,
  getDayRange,
  getDeviceName,
  getEmptyChart,
  getReferrerName,
  parseStatsSearch,
} from "~/web/lib/stats"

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

  const matches = router.matchRoutes(router.parseLocation(router.history.location))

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
    expect(getDayRange(undefined, now)).toEqual({ from: "2026-10-08", to: "2026-11-06" })
  })

  it("should reach back to the same date a year ago at 366 days", () => {
    expect(getDayRange(366, now)).toEqual({ from: "2025-11-06", to: "2026-11-06" })
  })

  it("should use the UTC day, whatever the local time", () => {
    const justAfterMidnight = new Date("2026-11-07T00:10:00.000Z")

    expect(getDayRange(7, justAfterMidnight).to).toBe("2026-11-07")
  })
})

describe("getChartPoints", () => {
  it("should place each day at UTC midnight", () => {
    const [point] = getChartPoints([{ date: "2026-11-06", clicks: 4 }])

    expect(point).toEqual({ date: new Date("2026-11-06T00:00:00.000Z"), value: 4, bar: 4 })
  })
})

describe("day labels", () => {
  const midnight = new Date("2026-11-06T00:00:00.000Z")

  it("should keep the UTC day on the axis", () => {
    expect(formatChartDay(midnight)).toBe("Nov 6")
  })

  it("should name UTC in the tooltip", () => {
    expect(formatTooltipDay(midnight)).toBe("November 6, 2026 (UTC)")
  })
})

describe("getChartLabel", () => {
  it("should name the range and the total", () => {
    const label = getChartLabel({ clicks: 1243, from: "2026-10-08", to: "2026-11-06" })

    expect(label).toBe(
      "Clicks per day from October 8, 2026 to November 6, 2026 (UTC), 1,243 clicks in total",
    )
  })

  it("should use the singular for one click", () => {
    const label = getChartLabel({ clicks: 1, from: "2026-11-06", to: "2026-11-06" })

    expect(label).toEndWith("1 click in total")
  })
})

describe("getChartNote", () => {
  it("should mention bots and UTC with no imports", () => {
    const note = getChartNote({ clicks: 3, lifetimeClicks: 3, importedClicks: 0 })

    expect(note).toBe("Bots are left out, and days are UTC.")
  })

  it("should explain why imports are missing from the chart", () => {
    const note = getChartNote({ clicks: 3, lifetimeClicks: 1203, importedClicks: 1200 })

    expect(note).toBe(
      "The lifetime total includes 1,200 imported clicks. Imports have no dates, so the chart never shows them. Bots are left out, and days are UTC.",
    )
  })

  it("should use the singular for one imported click", () => {
    const note = getChartNote({ clicks: 0, lifetimeClicks: 1, importedClicks: 1 })

    expect(note).toStartWith("The lifetime total includes 1 imported click.")
  })
})

describe("getEmptyChart", () => {
  it("should return nothing when the range has clicks", () => {
    expect(getEmptyChart({ clicks: 1, lifetimeClicks: 1, importedClicks: 0 }, 30)).toBeUndefined()
  })

  it("should describe a new link with no clicks", () => {
    const empty = getEmptyChart({ clicks: 0, lifetimeClicks: 0, importedClicks: 0 }, 30)

    expect(empty?.title).toBe("No clicks yet")
  })

  it("should describe a link with imported clicks only", () => {
    const empty = getEmptyChart({ clicks: 0, lifetimeClicks: 500, importedClicks: 500 }, 30)

    expect(empty?.title).toBe("No dated clicks yet")
  })

  it("should point at a longer range when clicks exist outside this one", () => {
    const empty = getEmptyChart({ clicks: 0, lifetimeClicks: 502, importedClicks: 500 }, 30)

    expect(empty).toEqual({
      title: "No clicks in this range",
      description: "Pick a longer range to see earlier clicks.",
    })
  })

  it("should not offer a longer range on the longest one", () => {
    const empty = getEmptyChart({ clicks: 0, lifetimeClicks: 502, importedClicks: 500 }, 366)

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
