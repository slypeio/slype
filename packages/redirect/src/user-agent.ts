import { isbot } from "isbot"
import { UAParser } from "ua-parser-js"

// Real user agents stay well under this, and a client can send a far longer header.
const MAX_USER_AGENT_LENGTH = 512

/** Reads the click fields a user agent holds. `Mobile Safari` and `Safari` count as one browser. */
export function parseUserAgent(userAgent: string | null) {
  // Every browser sends a user agent, so a request without one comes from a script.
  if (!userAgent) {
    return { device: null, browser: null, isBot: true }
  }

  const text = userAgent.slice(0, MAX_USER_AGENT_LENGTH)
  const parser = new UAParser(text)
  const browser = parser.getBrowser().name?.replace(/^Mobile /, "") ?? null

  // The parser gives desktop browsers no device type.
  const device = parser.getDevice().type ?? (browser ? "desktop" : null)

  return { device, browser, isBot: isbot(text) }
}
