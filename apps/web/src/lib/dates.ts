import { DAY_MS, HOUR_MS, MINUTE_MS } from "@underpin/utils"

/** The language of every date and figure the dashboard prints, for the parts that format their own. */
export const DISPLAY_LOCALE = "en-US"

/** Stamps read on a 24-hour clock. */
export const HOUR_CYCLE = "h23"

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

  const year = new Intl.DateTimeFormat(DISPLAY_LOCALE, { timeZone, year: "numeric" })
  const sameYear = year.format(instant) === year.format(now)

  return new Intl.DateTimeFormat(DISPLAY_LOCALE, {
    timeZone,
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
  }).format(instant)
}
