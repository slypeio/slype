import { detectBot } from "@underpin/analytics/bots"
import { parseUserAgent as parseBrowserNames } from "@underpin/analytics/user-agent"
import { UAParser } from "ua-parser-js"

// Real user agents stay well under this, and a client can send a far longer header. The bot check
// reads the whole header, because a crawler token can sit anywhere in it.
const MAX_USER_AGENT_LENGTH = 512

/**
 * Reads the click fields a user agent holds, with `ua-parser-js` 2.x, which Slype may use because
 * it is AGPL itself. `Mobile Safari` and `Safari` count as one browser. A user agent that names no
 * device counts as desktop, and only an empty one has no device.
 */
export function parseUserAgent(userAgent: string | null) {
  const { browserFamily, deviceType } = parseBrowserNames(
    userAgent?.slice(0, MAX_USER_AGENT_LENGTH),
    undefined,
    { parser: UAParser },
  )
  const botReason = detectBot(userAgent)

  return {
    device: deviceType || null,
    browser: browserFamily || null,
    // A browser too old for real traffic, the "spoofed" reason, still counts as a person.
    isBot: botReason === "crawler" || botReason === "missing",
  }
}
