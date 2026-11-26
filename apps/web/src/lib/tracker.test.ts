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
  it("hides the token in an invite page's URL", () => {
    const event = scrubEvent({ name: "pageview", url: "https://app.slype.example/invite/abc.def" })

    expect(event.url).toBe("https://app.slype.example/invite/token")
  })

  it("hides the token in the redirect param and the referrer", () => {
    const event = scrubEvent({
      name: "pageview",
      url: "https://app.slype.example/sign-up?redirect=%2Finvite%2Fabc.def",
      referrer: "https://app.slype.example/invite/abc.def?x=1",
    })

    expect(event).toEqual({
      name: "pageview",
      url: "https://app.slype.example/sign-up?redirect=%2Finvite%2Ftoken",
      referrer: "https://app.slype.example/invite/token?x=1",
    })
  })

  it("leaves other pages alone", () => {
    const event = { name: "pageview", url: "https://app.slype.example/links?page=2" }

    expect(scrubEvent(event)).toEqual(event)
  })
})
