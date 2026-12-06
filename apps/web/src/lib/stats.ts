import type { InferRouterOutputs } from "@orpc/server"
import { getZoneDayKey } from "@slype/core/time-zone"
import { formatCount, formatDate, formatNumber, shiftDayKey, ucFirst } from "@underpin/utils"
import type { AppRouter } from "api/orpc"
import { DISPLAY_LOCALE } from "~/lib/dates"

export type Stats = InferRouterOutputs<AppRouter>["stats"]["workspace"]

type StatsTotals = Pick<Stats, "clicks" | "lifetimeClicks" | "importedClicks">

export interface StatsSearch {
  days?: number
}

export const DEFAULT_RANGE_DAYS = 30
const LONGEST_RANGE_DAYS = 366

// A year back to the same date, both ends included, is the longest range the API accepts.
// The keys match the same ranges in Highseat's picker.
export const STATS_RANGES = [
  { value: 7, label: "7 days", shortcut: "W" },
  { value: 30, label: "30 days", shortcut: "T" },
  { value: 90, label: "90 days", shortcut: "N" },
  { value: 366, label: "1 year", shortcut: "L" },
]

const REGION_NAMES = new Intl.DisplayNames(DISPLAY_LOCALE, { type: "region" })

/**
 * Keeps a `days` value the range picker offers. The router merges this result over the raw search,
 * so the key is always returned: leaving it out would keep a bad value in place.
 */
export function parseStatsSearch(search: Record<string, unknown>): StatsSearch {
  const days = Number(search.days)
  const isOffered = STATS_RANGES.some(range => String(range.value) === String(search.days))

  return { days: isOffered && days !== DEFAULT_RANGE_DAYS ? days : undefined }
}

/** The days of a range that ends today in the workspace's zone, both inclusive. */
export function getDayRange(timeZone: string, days = DEFAULT_RANGE_DAYS, now = new Date()) {
  const to = getZoneDayKey(now, timeZone)

  return { from: shiftDayKey(to, 1 - days), to }
}

/**
 * One point per day in the workspace's zone. Parsing a bare day reads it as UTC midnight, so the
 * labels below format in UTC to print that same day back. Today is still running, so the chart
 * draws it dashed.
 */
export function getChartPoints(
  { timeline, timeZone }: Pick<Stats, "timeline" | "timeZone">,
  now = new Date(),
) {
  const today = getZoneDayKey(now, timeZone)

  return timeline.map(({ date, clicks }) => ({
    date: new Date(date),
    value: clicks,
    ...(date === today && { partial: true }),
  }))
}

/** A count with every digit: "182,880". */
export function formatExactCount(value: number) {
  return formatNumber(value)
}

/** A count at a glance, to one decimal: "950", "12.3K", "1.2M". */
export function formatCompactCount(value: number) {
  return formatNumber(value, { notation: "compact", maximumFractionDigits: 1 })
}

/** One row's part of the range's clicks. A part too small to round to a tenth still shows as one. */
export function formatShare(clicks: number, total: number) {
  if (total <= 0) {
    return ""
  }

  const share = clicks / total

  return share > 0 && share < 0.001
    ? "<0.1%"
    : formatNumber(share, { style: "percent", maximumFractionDigits: 1 })
}

export function formatChartDay(date: Date) {
  return formatDate(date, { month: "short", day: "numeric", timeZone: "UTC" })
}

export function formatTooltipDay(date: Date) {
  return formatDate(date, { dateStyle: "long", timeZone: "UTC" })
}

/** Names the chart for a screen reader: the days it covers and the clicks it adds up to. */
export function getChartLabel({ clicks, from, to }: Pick<Stats, "clicks" | "from" | "to">) {
  const total = formatCount(clicks, "click")
  const options = { dateStyle: "long", timeZone: "UTC" } as const

  return `Clicks per day from ${formatDate(from, options)} to ${formatDate(to, options)}, ${total} in total`
}

/** A zone's name as people read it: "America/New York". */
export function formatTimeZone(timeZone: string) {
  return timeZone.replaceAll("_", " ")
}

/** Says what the chart leaves out, why its sum can differ from the lifetime total, and its zone. */
export function getChartNote({ importedClicks, timeZone }: StatsTotals & Pick<Stats, "timeZone">) {
  const base = `Bots are left out, and each day starts at midnight in ${formatTimeZone(timeZone)}.`

  return importedClicks === 0 ? base : `Imports have no dates, so the chart skips them. ${base}`
}

/** The message that replaces the chart when the range holds no clicks, or nothing when it has some. */
export function findEmptyChart(
  { clicks, lifetimeClicks, importedClicks }: StatsTotals,
  rangeDays: number,
) {
  if (clicks > 0) {
    return
  }

  if (lifetimeClicks === 0) {
    return {
      title: "No clicks yet",
      description: "Clicks show up here after the first visit.",
    }
  }

  if (lifetimeClicks === importedClicks) {
    return {
      title: "No dated clicks yet",
      description:
        "Every click so far was imported, and imports have no dates. New clicks show up here by day.",
    }
  }

  return {
    title: "No clicks in this range",
    description:
      rangeDays < LONGEST_RANGE_DAYS
        ? "Pick a longer range to see earlier clicks."
        : "Older clicks still count toward the lifetime total, but 1 year is the longest range.",
  }
}

/** Names a country. `Intl.DisplayNames` throws on a code that is not a valid region, such as `T1`. */
export function getCountryName(code: string | null) {
  if (!code) {
    return "Unknown"
  }

  try {
    return REGION_NAMES.of(code.trim()) ?? code
  } catch {
    return code
  }
}

export function getDeviceName(device: string | null) {
  return device ? ucFirst(device) : "Unknown"
}

export function getBrowserName(browser: string | null) {
  return browser ?? "Unknown"
}

export function getReferrerName(referrer: string | null) {
  return referrer ?? "Direct"
}

/**
 * The range's clicks against the same number of days before it, as a fraction: 0.25 is a quarter
 * more. Nothing when the days before had no clicks, since no change from zero is a true figure.
 */
export function findClicksChange({
  clicks,
  previousClicks,
}: Pick<Stats, "clicks" | "previousClicks">) {
  return previousClicks > 0 ? (clicks - previousClicks) / previousClicks : undefined
}

/** The line under the lifetime total. The lifetime total counts imports, so it names them. */
export function getLifetimeHint({ importedClicks }: Pick<Stats, "importedClicks">) {
  return importedClicks > 0 ? `${formatExactCount(importedClicks)} imported` : "All time"
}
