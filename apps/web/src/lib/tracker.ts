import { type BeforeSendEvent, inject } from "highseat"

// The only query params that reach Highseat, beside the campaign tags it always keeps. Each holds an
// id, a number or an enum. Anything else, such as the links page's free-text `search` or the auth
// pages' `redirect`, can carry an email, a destination URL or an invite token.
const ALLOWED_PARAMS = ["days", "domainId", "page", "status", "tagId"]

// An invite link carries a signed token in its path, and whoever holds it can join the workspace.
const INVITE_PATH = /^\/invite\/[^/]+/

function scrubUrl(href: string) {
  try {
    const url = new URL(href)
    if (url.pathname === "/oauth/connect") {
      return null
    }

    url.pathname = url.pathname.replace(INVITE_PATH, "/invite/token")

    return url.href
  } catch {
    return null
  }
}

/**
 * Omit consent URLs and hide invite tokens, including in referrers. The tracker has already
 * dropped the params `ALLOWED_PARAMS` leaves out, and the hash.
 */
export function scrubEvent(event: BeforeSendEvent): BeforeSendEvent | null {
  const url = scrubUrl(event.url)

  if (!url) {
    return null
  }

  const referrer = event.referrer ? (scrubUrl(event.referrer) ?? "") : ""

  return { ...event, url, referrer: referrer || undefined }
}

/** Adds the Highseat tracker's script tag, and only when the server names a site. */
export function loadTracker(site: string | null | undefined) {
  if (site) {
    inject({ site, allowParams: ALLOWED_PARAMS, beforeSend: scrubEvent })
  }
}
