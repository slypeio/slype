import { z } from "zod"

// A zone name such as "Europe/Warsaw". It rules out the offsets Intl also accepts, such as "+01:00",
// because Postgres reads a bare offset with the opposite sign.
const ZONE_NAME = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/

/** The zone's canonical name, or undefined when the runtime does not know it. */
function findCanonicalTimeZone(value: string) {
  if (!ZONE_NAME.test(value)) {
    return
  }

  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone
  } catch {
    return
  }
}

/** An IANA zone name, stored in its canonical spelling: "europe/warsaw" becomes "Europe/Warsaw". */
export const timeZoneSchema = z
  .string()
  .trim()
  .max(64)
  .transform((value, context) => {
    const zone = findCanonicalTimeZone(value)

    if (!zone) {
      context.issues.push({
        code: "custom",
        input: value,
        message: "Pick a time zone from the list.",
      })
      return z.NEVER
    }

    return zone
  })

/** The calendar day an instant falls on in `timeZone`, as "YYYY-MM-DD". */
export function getZoneDayKey(date: Date | number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date)
  function part(type: Intl.DateTimeFormatPartTypes) {
    return parts.find(entry => entry.type === type)?.value ?? ""
  }

  return `${part("year")}-${part("month")}-${part("day")}`
}
