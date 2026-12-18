import { beforeEach, describe, expect, it, mock } from "bun:test"

const inject = mock((_options: unknown) => {})

void mock.module("highseat", () => ({ inject }))

const { loadTracker, scrubEvent } = await import("~/lib/tracker")

describe("loadTracker", () => {
  beforeEach(() => {
    inject.mockClear()
  })

  it("loads no tracker script when the server names no site", () => {
    loadTracker(null)
    loadTracker(undefined)
    loadTracker("")

    expect(inject).not.toHaveBeenCalled()
  })

  it("loads the tracker for the site the server names, keeping only params with no free text", () => {
    loadTracker("site_slype_test")

    expect(inject).toHaveBeenCalledWith({
      site: "site_slype_test",
      allowParams: ["days", "domainId", "page", "status", "tagId"],
      beforeSend: scrubEvent,
    })
  })
})

describe("scrubEvent", () => {
  const ORIGIN = "https://app.slype.example"

  it("hides the token in an invite page's URL and in the referrer", () => {
    const event = scrubEvent({
      name: "pageview",
      url: `${ORIGIN}/invite/abc.def`,
      referrer: `${ORIGIN}/invite/abc.def?page=2`,
    })

    expect(event).toEqual({
      name: "pageview",
      url: `${ORIGIN}/invite/token`,
      referrer: `${ORIGIN}/invite/token?page=2`,
    })
  })

  it("omits OAuth consent pages and their referrers", () => {
    const url = `${ORIGIN}/oauth/connect?state=private`
    expect(scrubEvent({ name: "pageview", url })).toBeNull()
    expect(scrubEvent({ name: "pageview", url: ORIGIN, referrer: url })?.referrer).toBeUndefined()
  })

  it("leaves every other page alone", () => {
    const event = { name: "pageview", url: `${ORIGIN}/links?page=2`, referrer: `${ORIGIN}/stats` }

    expect(scrubEvent(event)).toEqual(event)
  })

  it("drops an event whose URL cannot be read", () => {
    expect(scrubEvent({ name: "pageview", url: "not a url" })).toBeNull()
  })
})
