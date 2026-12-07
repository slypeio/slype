import { formatTimeZone } from "~/lib/stats"

/**
 * Every IANA zone the browser knows, UTC first. The engine's own list, so it follows the
 * platform's time zone data instead of aging with the app.
 */
const TIME_ZONES = ["UTC", ...Intl.supportedValuesOf("timeZone").filter(zone => zone !== "UTC")]

/**
 * The zones as a `SelectField` takes them. A stored zone this browser does not list, such as one
 * saved under an older name, stays at the end, so the field never shows a blank choice.
 */
export function getTimeZoneItems(current: string) {
  const zones = TIME_ZONES.includes(current) ? TIME_ZONES : [...TIME_ZONES, current]

  return Object.fromEntries(zones.map(zone => [zone, formatTimeZone(zone)]))
}
