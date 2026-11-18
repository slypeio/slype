import { detectBot } from "@underpin/analytics/bots"
import { parseUserAgent as parseNames } from "@underpin/analytics/user-agent"

// Real user agents stay well under this, and a client can send a far longer header.
const MAX_USER_AGENT_LENGTH = 512

/**
 * Reads the click fields a user agent holds. `Mobile Safari` and `Safari` count as one browser. A
 * user agent that names no device counts as desktop, and only an empty one has no device.
 */
export function parseUserAgent(userAgent: string | null) {
  const text = userAgent?.slice(0, MAX_USER_AGENT_LENGTH) ?? ""
  const { browserFamily, deviceType } = parseNames(text)

  // A browser too old for real traffic still counts as a person, as it always has here.
  const bot = detectBot(text)

  return {
    device: deviceType || null,
    browser: browserFamily || null,
    isBot: bot === "crawler" || bot === "missing",
  }
}
