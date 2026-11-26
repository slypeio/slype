import { createTracker, type Tracker } from "highseat/server"
import type { EventName, EventProperties } from "./events"

interface Credentials {
  site: string
  secret: string
}

interface CredentialSettings {
  NODE_ENV: string
  HIGHSEAT_SITE?: string
  HIGHSEAT_SECRET?: string
}

type Logger = Pick<Console, "debug" | "warn" | "error">

export interface TrackOptions<Name extends EventName = EventName> {
  event: Name
  properties: EventProperties[Name]
  // Defaults to the owner of `properties.workspaceId`, for an event no user caused, such as a
  // background check.
  userId?: string | null
}

export interface Analytics {
  // The site id the dashboard loads the tracker for, or null when tracking is off.
  site: string | null
  track<Name extends EventName>(options: TrackOptions<Name>): void
  close(timeout: number): Promise<void>
}

interface AnalyticsOptions {
  credentials: Credentials | null
  // Highseat files a server event only under a hostname of the site.
  hostname: string
  findWorkspaceOwnerId(workspaceId: string): Promise<string | null | undefined>
  fetch?: typeof fetch
  logger?: Logger
}

/**
 * The Highseat credentials, only under `NODE_ENV=production` and only when both are set. Anything
 * else turns tracking off, so a self-hosted install sends nothing unless it names its own site.
 */
export function findHighseatCredentials(settings: CredentialSettings): Credentials | null {
  const { NODE_ENV, HIGHSEAT_SITE: site, HIGHSEAT_SECRET: secret } = settings

  return NODE_ENV === "production" && site && secret ? { site, secret } : null
}

/** A value that is not a site secret throws, and a bad setting must never stop the boot. */
function findTracker(options: AnalyticsOptions, logger: Logger): Tracker | null {
  if (!options.credentials) {
    return null
  }

  try {
    return createTracker({
      ...options.credentials,
      hostname: options.hostname,
      fetch: options.fetch,
      onError: ({ type, message, status }) => {
        logger.warn("Highseat did not store events", { type, message, status })
      },
    })
  } catch (error) {
    logger.warn("Highseat tracking is off, because its settings are not valid", error)
    return null
  }
}

/**
 * The server's Highseat client. Without credentials it logs each event at debug and sends nothing.
 * Tracking never fails or slows down the action that caused it, so each event is sent in the
 * background, and a failure only reaches the log.
 */
export function createAnalytics(options: AnalyticsOptions): Analytics {
  const logger = options.logger ?? console
  const tracker = findTracker(options, logger)

  async function send({ event, properties, userId }: TrackOptions) {
    if (!tracker) {
      logger.debug("track (analytics off)", { event, ...properties })
      return
    }

    const workspaceId = "workspaceId" in properties ? properties.workspaceId : undefined
    const owner = userId ?? (workspaceId ? await options.findWorkspaceOwnerId(workspaceId) : null)

    if (!owner) {
      logger.warn("An analytics event has no user", { event })
      return
    }

    tracker.track(event, properties, { userId: owner })
  }

  return {
    site: tracker ? (options.credentials?.site ?? null) : null,

    track(trackOptions) {
      send(trackOptions).catch(error => {
        logger.error("An analytics event failed", { event: trackOptions.event, error })
      })
    },

    async close(timeout) {
      await tracker?.close({ timeout })
    },
  }
}
