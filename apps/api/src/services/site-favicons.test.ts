import { describe, expect, it } from "bun:test"
import { HttpStatusError, type downloadPublicUrl } from "@underpin/fetch"
import { getIconLinks, siteProvider } from "./site-favicons"

const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
const ICO = Uint8Array.of(0, 0, 1, 0, 1, 0)
const SVG = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>")
const PAGE_URL = new URL("https://acme.com/")

interface FakeResponse {
  body: Uint8Array
  /** Where the request lands after its redirects. Defaults to the URL asked for. */
  url?: string
}

/** A download held in memory. A URL it does not know answers 404. */
function createFakeDownload(responses: Record<string, FakeResponse>) {
  const asked: string[] = []

  async function download(...[input]: Parameters<typeof downloadPublicUrl>) {
    const url = String(input)
    asked.push(url)
    const response = responses[url]

    if (!response) {
      throw new HttpStatusError(404, new URL(url))
    }

    return { body: response.body, contentType: "", url: new URL(response.url ?? url) }
  }

  return { asked, download }
}

function html(head: string) {
  return { body: new TextEncoder().encode(`<!doctype html><html><head>${head}</head></html>`) }
}

describe("getIconLinks", () => {
  it("should list browser icons before Apple touch icons, resolved against the page", () => {
    const head = `
      <link rel="apple-touch-icon" href="/touch.png">
      <link href="https://cdn.acme.com/icon.png" rel="shortcut icon" type="image/x-icon"/>
      <link rel=icon href=/small.png sizes=16x16>
    `

    expect(getIconLinks(head, PAGE_URL)).toEqual([
      "https://cdn.acme.com/icon.png",
      "https://acme.com/small.png",
      "https://acme.com/touch.png",
    ])
  })

  it("should leave out SVG icons", () => {
    const head = `
      <link rel="icon" type="image/svg+xml" href="/icon">
      <link rel="icon" href="/favicon.SVG">
      <link rel="mask-icon" href="/mask.png">
    `

    expect(getIconLinks(head, PAGE_URL)).toEqual([])
  })

  it.each(["data:image/png;base64,AAAA", "javascript:alert(1)", ""])(
    "should leave out the href %p",
    href => {
      expect(getIconLinks(`<link rel="icon" href="${href}">`, PAGE_URL)).toEqual([])
    },
  )

  it("should decode an escaped ampersand", () => {
    expect(getIconLinks(`<link rel='icon' href='/icon.png?a=1&amp;b=2'>`, PAGE_URL)).toEqual([
      "https://acme.com/icon.png?a=1&b=2",
    ])
  })

  it("should skip tags that only start with link", () => {
    expect(
      getIconLinks(`<linked rel="icon" href="/a.png"><link rel="icon" href="/b.png">`, PAGE_URL),
    ).toEqual(["https://acme.com/b.png"])
  })

  it("should read a page full of unclosed link tags in linear time", () => {
    const page = "<link ".repeat(500_000)
    const started = performance.now()

    expect(getIconLinks(page, PAGE_URL)).toEqual([])
    expect(performance.now() - started).toBeLessThan(500)
  })

  it("should read only the head", () => {
    const page = `<head></head><body><link rel="icon" href="/body.png"></body>`

    expect(getIconLinks(page, PAGE_URL)).toEqual([])
  })
})

describe("siteProvider", () => {
  it("should use the site's favicon.ico when it is an image", async () => {
    const { asked, download } = createFakeDownload({
      "https://acme.com/favicon.ico": { body: ICO },
    })

    const favicon = await siteProvider({ timeout: 1000, download }).find("acme.com")

    expect(favicon).toEqual({ body: ICO, contentType: "image/x-icon" })
    expect(asked).toEqual(["https://acme.com/favicon.ico"])
  })

  it("should fall back to an icon the home page declares", async () => {
    const { asked, download } = createFakeDownload({
      "https://acme.com/": html(`
        <link rel="icon" href="/icon.svg">
        <link rel="icon" href="/broken.png">
        <link rel="icon" href="/icon.png">
      `),
      "https://acme.com/icon.png": { body: PNG },
    })

    const favicon = await siteProvider({ timeout: 1000, download }).find("acme.com")

    expect(favicon).toEqual({ body: PNG, contentType: "image/png" })
    expect(asked).toEqual([
      "https://acme.com/favicon.ico",
      "https://acme.com/",
      "https://acme.com/broken.png",
      "https://acme.com/icon.png",
    ])
  })

  it("should resolve the page's icons against the URL it landed on", async () => {
    const { download } = createFakeDownload({
      "https://acme.com/": {
        ...html(`<link rel="icon" href="icon.png">`),
        url: "https://www.acme.com/en/",
      },
      "https://www.acme.com/en/icon.png": { body: PNG },
    })

    expect(await siteProvider({ timeout: 1000, download }).find("acme.com")).not.toBeNull()
  })

  it("should fall back to the registrable domain for a subdomain", async () => {
    const { asked, download } = createFakeDownload({
      "https://acme.com/favicon.ico": { body: ICO },
    })

    expect(await siteProvider({ timeout: 1000, download }).find("go.acme.com")).not.toBeNull()
    expect(asked).toEqual([
      "https://go.acme.com/favicon.ico",
      "https://go.acme.com/",
      "https://acme.com/favicon.ico",
    ])
  })

  it("should not borrow the icon of a shared host", async () => {
    const { asked, download } = createFakeDownload({})

    expect(await siteProvider({ timeout: 1000, download }).find("acme.vercel.app")).toBeNull()
    expect(asked).toEqual(["https://acme.vercel.app/favicon.ico", "https://acme.vercel.app/"])
  })

  it("should refuse a body that is not a raster image", async () => {
    const { download } = createFakeDownload({
      "https://acme.com/favicon.ico": { body: SVG },
      "https://acme.com/": html(`<link rel="icon" href="/icon.png">`),
      "https://acme.com/icon.png": { body: new TextEncoder().encode("<!doctype html>") },
    })

    expect(await siteProvider({ timeout: 1000, download }).find("acme.com")).toBeNull()
  })

  it("should try at most three declared icons", async () => {
    const links = ["a", "b", "c", "d"].map(name => `<link rel="icon" href="/${name}.png">`)
    const { asked, download } = createFakeDownload({
      "https://acme.com/": html(links.join("")),
      "https://acme.com/d.png": { body: PNG },
    })

    expect(await siteProvider({ timeout: 1000, download }).find("acme.com")).toBeNull()
    expect(asked).not.toContain("https://acme.com/d.png")
  })

  it("should stop when the lookup is cancelled", async () => {
    const controller = new AbortController()

    async function download(): ReturnType<typeof downloadPublicUrl> {
      controller.abort()
      throw new Error("aborted")
    }

    const error = await siteProvider({ timeout: 1000, download })
      .find("acme.com", controller.signal)
      .catch((reason: unknown) => reason)

    expect(error).toEqual(new Error("aborted"))
  })
})
