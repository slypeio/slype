import type { Analytics, TrackOptions } from "./client"
import type { EventName } from "./events"

/** An analytics client that keeps each event in memory, so a test can check what an action sent. */
export function createTestAnalytics(site: string | null = null) {
  const events: TrackOptions[] = []

  const analytics: Analytics = {
    site,
    track(options) {
      events.push(options)
    },
    async close() {},
  }

  /** The events with this name, in the order they were sent. */
  function getEvents<Name extends EventName>(event: Name) {
    return events.filter((recorded): recorded is TrackOptions<Name> => recorded.event === event)
  }

  return { analytics, events, getEvents }
}
