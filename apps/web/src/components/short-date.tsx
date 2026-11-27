import { RelativeTime } from "@underpin/ui/relative-time"
import { DISPLAY_LOCALE, formatShortDate, HOUR_CYCLE } from "~/lib/dates"

interface ShortDateProps {
  date: Date | string
}

/** A past moment short enough for a column, with the full date on hover. */
export function ShortDate({ date }: ShortDateProps) {
  return (
    <RelativeTime date={date} locale={DISPLAY_LOCALE} hourCycle={HOUR_CYCLE}>
      {formatShortDate(date)}
    </RelativeTime>
  )
}
