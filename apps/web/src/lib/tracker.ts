import { type BeforeSendEvent, inject } from "highseat"

// An invite link carries a signed token, in its path or in the auth pages' `redirect` param, and
// whoever holds it can join the workspace.
const INVITE_TOKEN = /(\/|%2F)invite(\/|%2F)[^/?#&]+/gi

function scrubInviteTokens(url: string) {
  return url.replace(INVITE_TOKEN, "$1invite$2token")
}

/** Keeps invite tokens out of every event, page views on client-side navigation included. */
export function scrubEvent(event: BeforeSendEvent): BeforeSendEvent {
  return {
    ...event,
    url: scrubInviteTokens(event.url),
    referrer: event.referrer && scrubInviteTokens(event.referrer),
  }
}

/** Adds the Highseat tracker's script tag, and only when the server names a site. */
export function loadTracker(site: string | null | undefined) {
  if (site) {
    inject({ site, beforeSend: scrubEvent })
  }
}
