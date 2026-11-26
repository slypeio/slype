import { type BeforeSendEvent, inject } from "highseat"

// The only query params that reach Highseat, beside the campaign tags it always keeps. Each holds an
// id, a number or an enum. Anything else, such as the links page's free-text `search` or the auth
// pages' `redirect`, can carry an email, a destination URL or an invite token.
const ALLOWED_PARAMS = ["days", "domainId", "page", "status", "tagId"]

// An invite link carries a signed token in its path, and whoever holds it can join the workspace.
const INVITE_PATH = /^\/invite\/[^/]+/

function hideInviteToken(href: string) {
  try {
    const url = new URL(href)
    url.pathname = url.pathname.replace(INVITE_PATH, "/invite/token")

    return url.href
  } catch {
    return null
  }
}

/**
 * Hides an invite token in each event's URL and referrer, page views on client-side navigation
 * included. The tracker has already dropped the params `ALLOWED_PARAMS` leaves out, and the hash.
 * An event whose own URL cannot be read is dropped.
 */
export function scrubEvent(event: BeforeSendEvent): BeforeSendEvent | null {
  const url = hideInviteToken(event.url)

  if (!url) {
    return null
  }

  const referrer = event.referrer ? (hideInviteToken(event.referrer) ?? "") : ""

  return { ...event, url, referrer: referrer || undefined }
}

/** Adds the Highseat tracker's script tag, and only when the server names a site. */
export function loadTracker(site: string | null | undefined) {
  if (site) {
    inject({ site, allowParams: ALLOWED_PARAMS, beforeSend: scrubEvent })
  }
}
