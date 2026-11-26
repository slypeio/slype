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

  it("loads the tracker for the site the server names, with the scrubbing hook", () => {
    loadTracker("site_slype_test")

    expect(inject).toHaveBeenCalledWith({ site: "site_slype_test", beforeSend: scrubEvent })
  })
})

describe("scrubEvent", () => {
  const ORIGIN = "https://app.slype.example"

  function scrubUrl(url: string) {
    return scrubEvent({ name: "pageview", url })?.url
  }

  it("hides the token in an invite page's URL", () => {
    expect(scrubUrl(`${ORIGIN}/invite/abc.def`)).toBe(`${ORIGIN}/invite/token`)
  })

  it("drops the links page's free-text search, and keeps its filters", () => {
    const id = "0199a1b2-0000-7000-8000-000000000001"

    expect(scrubUrl(`${ORIGIN}/links?search=jane.doe%40acme.com&tagId=${id}&page=2`)).toBe(
      `${ORIGIN}/links?tagId=${id}&page=2`,
    )
    expect(scrubUrl(`${ORIGIN}/links?search=https%3A%2F%2Facme.com%2Fpricing`)).toBe(
      `${ORIGIN}/links`,
    )
  })

  it("drops the redirect param, which can carry a search or an invite token", () => {
    const searchRedirect = encodeURIComponent("/links?search=jane.doe@acme.com")
    const inviteRedirect = encodeURIComponent("/invite/abc.def")

    expect(scrubUrl(`${ORIGIN}/sign-in?redirect=${searchRedirect}`)).toBe(`${ORIGIN}/sign-in`)
    expect(scrubUrl(`${ORIGIN}/sign-up?redirect=${inviteRedirect}`)).toBe(`${ORIGIN}/sign-up`)
  })

  it("drops any param it does not know, and the hash", () => {
    expect(scrubUrl(`${ORIGIN}/stats?days=7&email=jane%40acme.com#top`)).toBe(
      `${ORIGIN}/stats?days=7`,
    )
  })

  it("scrubs the referrer the same way", () => {
    const event = scrubEvent({
      name: "pageview",
      url: `${ORIGIN}/links/abc`,
      referrer: `${ORIGIN}/links?search=jane.doe%40acme.com&status=active`,
    })

    expect(event).toEqual({
      name: "pageview",
      url: `${ORIGIN}/links/abc`,
      referrer: `${ORIGIN}/links?status=active`,
    })
  })

  it("drops an event whose URL cannot be read", () => {
    expect(scrubEvent({ name: "pageview", url: "not a url" })).toBeNull()
  })

  it("leaves a page with only kept params alone", () => {
    const event = { name: "pageview", url: `${ORIGIN}/links?page=2` }

    expect(scrubEvent(event)).toEqual(event)
  })
})
