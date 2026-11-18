import { describe, expect, it } from "bun:test"
import { parseUserAgent } from "./user-agent"

const CHROME_ON_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"
const SAFARI_ON_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1"
const SAFARI_ON_IPAD =
  "Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1"
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"

describe("parseUserAgent", () => {
  it("should read a desktop browser", () => {
    expect(parseUserAgent(CHROME_ON_MAC)).toEqual({
      device: "desktop",
      browser: "Chrome",
      isBot: false,
    })
  })

  it("should read a phone and drop the Mobile prefix from its browser", () => {
    expect(parseUserAgent(SAFARI_ON_IPHONE)).toEqual({
      device: "mobile",
      browser: "Safari",
      isBot: false,
    })
  })

  it("should read a tablet", () => {
    expect(parseUserAgent(SAFARI_ON_IPAD).device).toBe("tablet")
  })

  it.each([
    [GOOGLEBOT],
    ["Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)"],
    ["facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"],
    ["Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)"],
    ["Twitterbot/1.0"],
    ["curl/8.7.1"],
    ["python-requests/2.32.3"],
  ])("should flag %s as a bot", userAgent => {
    expect(parseUserAgent(userAgent).isBot).toBe(true)
  })

  it("should flag a request with no user agent as a bot", () => {
    expect(parseUserAgent(null)).toEqual({ device: null, browser: null, isBot: true })
  })

  it("should flag an empty user agent as a bot", () => {
    expect(parseUserAgent("").isBot).toBe(true)
  })

  it("should give a client it cannot read no browser, and count it as desktop", () => {
    expect(parseUserAgent("curl/8.7.1")).toMatchObject({ device: "desktop", browser: null })
  })

  it("should not flag a browser only for being old", () => {
    const oldChrome =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/70.0.3538.77 Safari/537.36"

    expect(parseUserAgent(oldChrome)).toEqual({
      device: "desktop",
      browser: "Chrome",
      isBot: false,
    })
  })

  it("should flag a crawler token that sits past the parsed length", () => {
    const userAgent = `${CHROME_ON_MAC} ${"x".repeat(600)} ${GOOGLEBOT}`

    expect(parseUserAgent(userAgent)).toEqual({ device: "desktop", browser: "Chrome", isBot: true })
  })

  it("should read a very long user agent by its start", () => {
    expect(parseUserAgent(`${GOOGLEBOT}${"x".repeat(100_000)}`).isBot).toBe(true)
  })
})
