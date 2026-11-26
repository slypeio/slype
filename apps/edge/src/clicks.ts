import type { MessageBatch, Queue } from "@cloudflare/workers-types"
import type { ClickStorage, CountryLookup } from "@slype/redirect"
import type { ClickMessage } from "@slype/redirect/edge"
import { type AppClient, AppResponseError } from "./app-client"

// A failed message waits 1 minute, then twice as long after each try, up to 6 hours. With the
// 20 retries in `wrangler.jsonc`, a click survives about 3 days of the app being down. After that
// it moves to the dead-letter queue, which this Worker also consumes, with up to 100 retries.
const FIRST_RETRY_SECONDS = 60
const MAX_RETRY_SECONDS = 6 * 60 * 60

// The answers that say the body itself is wrong. Any other answer can pass on a later try.
const DROPPED_STATUSES = new Set([400, 413])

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

/** Returns how long a message waits before its next try, from how many tries it has had. */
export function getRetryDelay(attempts: number) {
  const delay = FIRST_RETRY_SECONDS * 2 ** Math.max(attempts - 1, 0)

  return Math.min(delay, MAX_RETRY_SECONDS)
}

/**
 * Sends a batch of clicks to the app. The app skips a click it already stored, so a batch that
 * failed halfway can be sent again whole. Only a 400 or 413 drops the batch: the app read it and
 * refused its body, so a retry would fail the same way. Every other failure retries, including a
 * 401 or 404 while the secret rotates and a 408 or 429 from a proxy.
 */
export async function forwardClicks(
  batch: MessageBatch<ClickMessage>,
  app: Pick<AppClient, "saveClicks">,
) {
  try {
    await app.saveClicks(batch.messages.map(message => message.body))
    batch.ackAll()
  } catch (error) {
    if (error instanceof AppResponseError && DROPPED_STATUSES.has(error.status)) {
      console.warn(
        `The app refused ${batch.messages.length} clicks with ${error.status}, dropped them`,
      )
      batch.ackAll()
      return
    }

    console.error(`Could not send ${batch.messages.length} clicks to the app, will retry`, error)

    for (const message of batch.messages) {
      message.retry({ delaySeconds: getRetryDelay(message.attempts) })
    }
  }
}
