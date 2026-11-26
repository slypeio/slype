import { type BeforeSendEvent, inject } from "highseat"

// The only query params that reach Highseat. Each holds an id, a number or an enum. Anything else,
// such as the links page's free-text `search` or the auth pages' `redirect`, can carry an email, a
// destination URL or an invite token, so it is dropped.
const KEPT_PARAMS = new Set(["days", "domainId", "page", "status", "tagId"])

// An invite link carries a signed token in its path, and whoever holds it can join the workspace.
const INVITE_PATH = /^\/invite\/[^/]+/

/** Keeps the allowed params only, and hides an invite token. An unreadable URL is dropped. */
function scrubUrl(href: string) {
  let url: URL

  try {
    url = new URL(href)
  } catch {
    return null
  }

  // A copy of the keys, because deleting from the params while iterating them skips entries.
  for (const key of Array.from(url.searchParams.keys())) {
    if (!KEPT_PARAMS.has(key)) {
      url.searchParams.delete(key)
    }
  }

  url.pathname = url.pathname.replace(INVITE_PATH, "/invite/token")
  url.hash = ""

  return url.href
}

/**
 * Keeps free text and invite tokens out of every event, page views on client-side navigation
 * included. An event whose own URL cannot be read is dropped.
 */
export function scrubEvent(event: BeforeSendEvent): BeforeSendEvent | null {
  const url = scrubUrl(event.url)

  if (!url) {
    return null
  }

  const referrer = event.referrer ? scrubUrl(event.referrer) : null

  return { ...event, url, ...(referrer ? { referrer } : { referrer: undefined }) }
}

/** Adds the Highseat tracker's script tag, and only when the server names a site. */
export function loadTracker(site: string | null | undefined) {
  if (site) {
    inject({ site, beforeSend: scrubEvent })
  }
}
