import { type Favicon, type FaviconProvider, findImageType } from "@underpin/favicon"
import { downloadPublicUrl } from "@underpin/fetch"
import { getDomain } from "tldts"

/** A real favicon is a few kilobytes. */
const MAX_ICON_BYTES = 128 * 1024

// A page can carry megabytes of inline script before its `<head>` ends, and the download refuses a
// body above the limit rather than cutting it short.
const MAX_PAGE_BYTES = 4 * 1024 * 1024

/** How many of the icons a page declares are tried before giving up on that page. */
const MAX_ICON_LINKS = 3

// Some sites refuse a request without a browser-like agent, so this one names itself as a bot.
const USER_AGENT = "Mozilla/5.0 (compatible; Slype favicon fetcher)"

// A real `<link>` tag is a few hundred characters. A longer one is skipped unread.
const MAX_TAG_LENGTH = 2048
const ATTRIBUTE = /([^\s"'=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g

type Download = typeof downloadPublicUrl

interface SiteProviderOptions {
  /** The time limit for each request, in milliseconds. */
  timeout: number
  /** Replaces `downloadPublicUrl` in tests. Keep its address checks in any replacement. */
  download?: Download
}

/**
 * The host, then its registrable domain when that differs, so `get.sellfy.com` shows the icon of
 * `sellfy.com`. Private suffixes such as `vercel.app` count as public ones, so one site on a shared
 * host never borrows the host's icon.
 */
function getCandidateHosts(hostname: string) {
  const domain = getDomain(hostname, { allowPrivateDomains: true })

  return domain && domain !== hostname ? [hostname, domain] : [hostname]
}

/**
 * Yields each `<link ...>` tag in one pass over the text, so a page full of unclosed tags costs no
 * more than a normal one. A regular expression would rescan the rest of the page for each of them.
 */
function* getLinkTags(html: string) {
  const lower = html.toLowerCase()
  let start = lower.indexOf("<link")

  while (start !== -1) {
    const end = lower.indexOf(">", start)

    // No later tag can close either, so the scan ends here.
    if (end === -1) {
      return
    }

    const nameEnd = lower[start + 5]

    if (end - start <= MAX_TAG_LENGTH && (nameEnd === undefined || /[\s/>]/.test(nameEnd))) {
      yield html.slice(start, end + 1)
    }

    start = lower.indexOf("<link", end)
  }
}

function readAttributes(tag: string) {
  const attributes = new Map<string, string>()

  // The slice skips `<link`, so the tag name is not read as an attribute.
  for (const [, name = "", ...values] of tag.slice(5).matchAll(ATTRIBUTE)) {
    attributes.set(name.toLowerCase(), values.find(value => value !== undefined) ?? "")
  }

  return attributes
}

/**
 * Lists the icons a page declares in its `<head>`, browser icons before Apple touch icons. An SVG
 * is left out, because only raster images pass.
 */
export function getIconLinks(html: string, pageUrl: URL) {
  const headEnd = html.search(/<\/head>/i)
  const head = headEnd === -1 ? html : html.slice(0, headEnd)
  const icons: string[] = []
  const touchIcons: string[] = []

  for (const tag of getLinkTags(head)) {
    const attributes = readAttributes(tag)
    const rel = attributes.get("rel")?.toLowerCase().split(/\s+/) ?? []
    const href = attributes.get("href")?.trim().replaceAll("&amp;", "&")
    const url = href ? URL.parse(href, pageUrl) : null

    if (
      !url ||
      !["http:", "https:"].includes(url.protocol) ||
      attributes.get("type")?.includes("svg") ||
      url.pathname.toLowerCase().endsWith(".svg")
    ) {
      continue
    }

    if (rel.includes("icon")) {
      icons.push(url.href)
    } else if (rel.some(value => value.startsWith("apple-touch-icon"))) {
      touchIcons.push(url.href)
    }
  }

  return [...icons, ...touchIcons]
}

/**
 * Finds a site's icon the way a browser does: its `/favicon.ico`, then the icons its home page
 * declares. A subdomain without one falls back to its registrable domain. Every request goes
 * through `downloadPublicUrl`, so every address it reaches, redirects included, must be public,
 * and the host never leaves this server for a third party.
 *
 * Every failed request counts as a miss, so the result is null rather than an error.
 */
export function siteProvider({
  timeout,
  download = downloadPublicUrl,
}: SiteProviderOptions): FaviconProvider {
  async function fetchBody(url: string, maxBytes: number, accept: string, signal?: AbortSignal) {
    try {
      return await download(url, {
        maxBytes,
        timeout,
        signal,
        headers: { accept, "user-agent": USER_AGENT },
      })
    } catch (error) {
      // A cancelled lookup stops here. Any other failure only rules out this one URL.
      if (signal?.aborted) {
        throw error
      }
    }
  }

  async function fetchIcon(url: string, signal?: AbortSignal): Promise<Favicon | null> {
    const result = await fetchBody(url, MAX_ICON_BYTES, "image/*", signal)
    const contentType = result && findImageType(result.body)

    return contentType ? { body: result.body, contentType } : null
  }

  async function findHostIcon(host: string, signal?: AbortSignal) {
    const fallbackUrl = `https://${host}/favicon.ico`
    const fallback = await fetchIcon(fallbackUrl, signal)

    if (fallback) {
      return fallback
    }

    const page = await fetchBody(`https://${host}/`, MAX_PAGE_BYTES, "text/html", signal)

    if (!page) {
      return null
    }

    const links = getIconLinks(new TextDecoder().decode(page.body), page.url)
      .filter(link => link !== fallbackUrl)
      .slice(0, MAX_ICON_LINKS)

    for (const link of links) {
      const icon = await fetchIcon(link, signal)

      if (icon) {
        return icon
      }
    }

    return null
  }

  return {
    name: "site",
    async find(hostname, signal) {
      for (const host of getCandidateHosts(hostname)) {
        const icon = await findHostIcon(host, signal)

        if (icon) {
          return icon
        }
      }

      return null
    },
  }
}
