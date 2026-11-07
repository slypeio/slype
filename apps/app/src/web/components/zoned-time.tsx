import { RelativeTime, type RelativeTimeProps } from "@dirstack/ui/relative-time"
import { formatExactAgo, formatRelativeDate, getDateStamps } from "~/web/lib/dates"

interface ZonedTimeProps extends Omit<RelativeTimeProps, "tooltip" | "stamps" | "children"> {}

/** How long ago something happened. On hover: the exact span, then UTC and the reader's clock. */
export function ZonedTime({ date, ...props }: ZonedTimeProps) {
  return (
    <RelativeTime
      date={date}
      tooltip={formatExactAgo(date)}
      stamps={getDateStamps(date)}
      {...props}
    >
      {formatRelativeDate(date)}
    </RelativeTime>
  )
}
