/** The language of every date and figure the dashboard prints, for the parts that format their own. */
export const DISPLAY_LOCALE = "en-US"

/** Stamps read on a 24-hour clock. */
export const HOUR_CYCLE = "h23"

/** The reader's own zone. Tests pass a fixed one. */
const READER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * A moment short enough for a column, always with its year, "Oct 12, 2025", so every row of a
 * column reads the same.
 */
export function formatShortDate(date: Date | string, timeZone = READER_ZONE) {
  return new Intl.DateTimeFormat(DISPLAY_LOCALE, {
    timeZone,
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(date))
}
