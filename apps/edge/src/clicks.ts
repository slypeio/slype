import type { MessageBatch, Queue } from "@cloudflare/workers-types"
import type { ClickStorage, CountryLookup } from "@slype/redirect"
import type { ClickMessage } from "@slype/redirect/edge"
import type { AppClient } from "./app-client"

// The app may be restarting, so a failed batch waits before its next try.
const RETRY_DELAY_SECONDS = 60

// Codes Cloudflare uses for a request it could not place in a country.
const NO_COUNTRY = new Set(["XX", "T1"])

/** Sends each click to the queue. The handler calls it after the response. */
export function createQueueClickStorage(queue: Queue<ClickMessage>): ClickStorage {
  return {
    async record(click) {
      const message = {
        ...click,
        id: crypto.randomUUID(),
        clickedAt: click.clickedAt.toISOString(),
      }

      await queue.send(message, { contentType: "json" })
    },
  }
}

/**
 * Reads the country Cloudflare already resolved for the request. The visitor's IP address never
 * reaches the Worker's code, so it cannot reach a click.
 */
export const cloudflareCountryLookup: CountryLookup = {
  findCountry(request) {
    const country = (request as { cf?: { country?: unknown } }).cf?.country

    if (typeof country !== "string" || !/^[A-Z]{2}$/.test(country) || NO_COUNTRY.has(country)) {
      return null
    }

    return country
  },
}

/**
 * Sends a batch of clicks to the app. The app skips a click it already stored, so a batch that
 * failed halfway can be sent again whole.
 */
export async function forwardClicks(
  batch: MessageBatch<ClickMessage>,
  app: Pick<AppClient, "saveClicks">,
) {
  try {
    await app.saveClicks(batch.messages.map(message => message.body))
    batch.ackAll()
  } catch (error) {
    console.error(`Could not send ${batch.messages.length} clicks to the app, will retry`, error)
    batch.retryAll({ delaySeconds: RETRY_DELAY_SECONDS })
  }
}
