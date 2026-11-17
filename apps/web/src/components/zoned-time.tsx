import { RelativeTime, type RelativeTimeProps } from "@underpin/ui/relative-time"
import { formatFullDate, formatShortDate } from "~/lib/dates"

interface ZonedTimeProps extends Omit<RelativeTimeProps, "tooltip" | "stamps" | "children"> {}

/** A moment printed short, "Oct 12" or "3h", with the full date and time on hover. */
export function ZonedTime({ date, ...props }: ZonedTimeProps) {
  return (
    <RelativeTime date={date} tooltip={formatFullDate(date)} {...props}>
      {formatShortDate(date)}
    </RelativeTime>
  )
}
