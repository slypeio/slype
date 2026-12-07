import { formatDate } from "@underpin/utils"

/** The language of every date and figure the dashboard prints, for the parts that format their own. */
export const DISPLAY_LOCALE = "en-US"

/** Stamps read on a 24-hour clock. */
export const HOUR_CYCLE = "h23"

/** The reader's own zone. Tests pass a fixed one. */
export const READER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

/** A day for a column, always with its year, "Oct 12, 2025", so every row reads the same. */
export function formatShortDate(date: Date | string, timeZone = READER_ZONE) {
  return formatDate(date, { locale: DISPLAY_LOCALE, timeZone })
}
