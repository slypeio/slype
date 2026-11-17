import { DAY_MS, HOUR_MS, MINUTE_MS } from "@dirstack/utils"

/** The reader's own zone. Tests pass a fixed one. */
const READER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * A past moment, short enough for a column: "now", "12m" and "3h" within a day, then the day itself,
 * "Oct 12", with the year added once it is not the current one, "Oct 12, 2025".
 */
export function formatShortDate(date: Date | string, now = new Date(), timeZone = READER_ZONE) {
  const instant = new Date(date)
  const elapsed = now.getTime() - instant.getTime()

  if (elapsed < MINUTE_MS) {
    return "now"
  }

  if (elapsed < HOUR_MS) {
    return `${Math.floor(elapsed / MINUTE_MS)}m`
  }

  if (elapsed < DAY_MS) {
    return `${Math.floor(elapsed / HOUR_MS)}h`
  }

  const year = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric" })
  const sameYear = year.format(instant) === year.format(now)

  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
  }).format(instant)
}

/** The full moment on the reader's clock, for the hover: "October 12, 2026 at 14:32". */
export function formatFullDate(date: Date | string, timeZone = READER_ZONE) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    dateStyle: "long",
    timeStyle: "short",
    hourCycle: "h23",
  }).format(new Date(date))
}
