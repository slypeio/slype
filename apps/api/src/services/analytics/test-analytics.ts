import type { Analytics } from "./client"
import type { EventName, EventProperties } from "./events"

interface RecordedEvent<Name extends EventName = EventName> {
  event: Name
  userId?: string | null
  properties: EventProperties[Name]
}

/** An analytics client that keeps each event in memory, so a test can check what an action sent. */
export function createTestAnalytics(site: string | null = null) {
  const events: RecordedEvent[] = []

  const analytics: Analytics = {
    site,
    track(options) {
      events.push(options)
    },
    async close() {},
  }

  /** The events with this name, in the order they were sent. */
  function getEvents<Name extends EventName>(event: Name) {
    return events.filter((recorded): recorded is RecordedEvent<Name> => recorded.event === event)
  }

  return { analytics, events, getEvents }
}
