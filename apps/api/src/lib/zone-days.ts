import { Prisma } from "@slype/database/client"

// `Click.clickedAt` is a `timestamp` that holds UTC, so reading it in a zone takes two steps: mark it
// as UTC, then convert. Postgres applies the zone's rules on each date, daylight saving included.

/** The instant a calendar day starts in `timeZone`, as a UTC `timestamp` to compare columns with. */
export function getZoneDayStart(day: string, timeZone: string) {
  return Prisma.sql`((${day}::timestamp AT TIME ZONE ${timeZone}::text) AT TIME ZONE 'UTC')`
}

/** The calendar day a UTC `timestamp` column falls on in `timeZone`, as a `date`. */
export function getZoneDay(column: Prisma.Sql, timeZone: string) {
  return Prisma.sql`((${column} AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}::text)::date`
}
