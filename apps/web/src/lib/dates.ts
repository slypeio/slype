import { DAY_MS, HOUR_MS, MINUTE_MS } from "@underpin/utils"

const relativeFormat = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" })

const MONTH_MS = 30 * DAY_MS
const YEAR_MS = 365 * DAY_MS

/** A past moment in the largest unit that fits: "3 hours ago", "yesterday", "2 months ago". */
export function formatRelativeDate(date: Date | string, now = new Date()) {
  const elapsed = now.getTime() - new Date(date).getTime()

  if (elapsed < MINUTE_MS) {
    return "just now"
  }

  if (elapsed < HOUR_MS) {
    return relativeFormat.format(-Math.floor(elapsed / MINUTE_MS), "minute")
  }

  if (elapsed < DAY_MS) {
    return relativeFormat.format(-Math.floor(elapsed / HOUR_MS), "hour")
  }

  if (elapsed < MONTH_MS) {
    return relativeFormat.format(-Math.floor(elapsed / DAY_MS), "day")
  }

  if (elapsed < YEAR_MS) {
    return relativeFormat.format(-Math.floor(elapsed / MONTH_MS), "month")
  }

  return relativeFormat.format(-Math.floor(elapsed / YEAR_MS), "year")
}

/** A past moment in its two largest units, for the hover: "35 days, 2 hours ago". */
export function formatExactAgo(date: Date | string, now = new Date()) {
  const elapsed = now.getTime() - new Date(date).getTime()

  if (elapsed < MINUTE_MS) {
    return "just now"
  }

  const spans = [
    { unit: "day", count: Math.floor(elapsed / DAY_MS) },
    { unit: "hour", count: Math.floor((elapsed % DAY_MS) / HOUR_MS) },
    { unit: "minute", count: Math.floor((elapsed % HOUR_MS) / MINUTE_MS) },
  ]
  const parts = spans
    .filter(span => span.count > 0)
    .slice(0, 2)
    .map(span => `${span.count} ${span.unit}${span.count === 1 ? "" : "s"}`)

  return `${parts.join(", ")} ago`
}

function getStamp(instant: Date, timeZone: string) {
  const zone = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "shortOffset" })
  const label = zone.formatToParts(instant).find(part => part.type === "timeZoneName")?.value

  return {
    label: timeZone === "UTC" ? "UTC" : (label ?? timeZone),
    date: new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "long" }).format(instant),
    clock: new Intl.DateTimeFormat("en-US", { timeZone, timeStyle: "medium" }).format(instant),
  }
}

/** The moment on UTC and on the reader's clock, or UTC alone when the reader is on the same time. */
export function getDateStamps(
  date: Date | string,
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
) {
  const instant = new Date(date)
  const utc = getStamp(instant, "UTC")
  const local = getStamp(instant, timeZone)

  return utc.date === local.date && utc.clock === local.clock ? [utc] : [utc, local]
}
