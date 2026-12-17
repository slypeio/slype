import type { ToolCallTracker } from "highseat/mcp"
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
  toolTracker?: ToolCallTracker
  track<Name extends EventName>(options: TrackOptions<Name>): void
  close(timeout: number): Promise<void>
}

interface AnalyticsOptions {
  credentials: Credentials | null
  // Highseat files a server event only under a hostname of the site.
  hostname: string
  findWorkspaceOwnerId: (workspaceId: string) => Promise<string | null | undefined>
  logger?: Logger
  // A tracker to use in place of Highseat's, such as `createTestTracker()` from `highseat/testing`.
  tracker?: Tracker
}

/**
 * The Highseat credentials, only under `NODE_ENV=production` and only when both are set. Anything
 * else turns tracking off, so a self-hosted install sends nothing unless it names its own site.
 */
export function findHighseatCredentials(settings: CredentialSettings): Credentials | null {
  const { NODE_ENV, HIGHSEAT_SITE: site, HIGHSEAT_SECRET: secret } = settings

  return NODE_ENV === "production" && site && secret ? { site, secret } : null
}

/**
 * The server's Highseat client. Without credentials it logs each event at debug and sends nothing,
 * and a setting that cannot be right turns it off with a warning instead of stopping the boot.
 * Tracking never fails or slows down the action that caused it, so each event is sent in the
 * background, and a failure only reaches the log.
 */
export function createAnalytics(options: AnalyticsOptions): Analytics {
  const { credentials, hostname, findWorkspaceOwnerId, logger = console } = options
  let isValid = true

  const tracker =
    options.tracker ??
    createTracker({
      ...credentials,
      enabled: credentials !== null,
      // Off, the tracker never reads `HIGHSEAT_SITE`, so only these credentials can turn it on.
      dryRun:
        credentials === null && (event => logger.debug("Highseat event (tracking off)", event)),
      hostname,
      onError: ({ type, message, status }) => {
        // Reported once, while the tracker is created, which then sends nothing.
        if (type === "invalid") {
          isValid = false
        }

        logger.warn("Highseat did not store events", { type, message, status })
      },
    })

  async function send({ event, properties, userId }: TrackOptions) {
    const workspaceId = "workspaceId" in properties ? properties.workspaceId : undefined
    const owner = userId ?? (workspaceId ? await findWorkspaceOwnerId(workspaceId) : null)

    if (!owner) {
      logger.warn("An analytics event has no user", { event })
      return
    }

    tracker.track(event, properties, { userId: owner })
  }

  const site = credentials && isValid ? credentials.site : null
  return {
    site,
    // Client names and versions come from the request and can contain arbitrary text.
    toolTracker: site
      ? {
          track(event, { tool, status, duration_ms }) {
            tracker.track(event, {
              tool,
              status,
              duration_ms,
              client: "unknown",
              client_source: "none",
            })
          },
        }
      : undefined,

    track(trackOptions) {
      send(trackOptions).catch(error => {
        logger.error("An analytics event failed", { event: trackOptions.event, error })
      })
    },

    close: timeout => tracker.close({ timeout }),
  }
}
