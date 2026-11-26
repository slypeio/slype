import type { ClickEvent, RedirectDomain, RedirectLink } from "./types"

/**
 * What the cloud Worker and the app agree on: the KV keys and values, and the click messages. It
 * holds no Cloudflare code, so the app can import it without a Cloudflare dependency.
 */

/** A link as KV stores it. The domain ID guards against a key left over from a deleted domain. */
export interface KvLink extends RedirectLink {
  domainId: string
}

/** A click on its way from the Worker to the app. The ID makes a redelivered message harmless. */
export interface ClickMessage extends Omit<ClickEvent, "clickedAt"> {
  id: string
  clickedAt: string
}

// KV refuses a key longer than 512 bytes.
const MAX_KEY_BYTES = 512

const encoder = new TextEncoder()

/** Returns the KV key of a domain. Hostnames have no slash, so it never collides with a link key. */
export function getDomainKey(hostname: string) {
  return hostname.toLowerCase()
}

/** Returns the prefix every link key on a hostname starts with. */
export function getLinkKeyPrefix(hostname: string) {
  return `${getDomainKey(hostname)}/`
}

/**
 * Returns the KV key of a link. Slugs match in any case, so the key is lowercase. A key that would
 * pass KV's size limit uses the slug's SHA-256 hash after a `#`. A slug that starts with `#` is
 * hashed too, so a visitor cannot ask for a hashed key by its hash.
 */
export async function getLinkKey(hostname: string, slug: string) {
  const lowercaseSlug = slug.toLowerCase()
  const key = `${getLinkKeyPrefix(hostname)}${lowercaseSlug}`

  if (!lowercaseSlug.startsWith("#") && encoder.encode(key).length <= MAX_KEY_BYTES) {
    return key
  }

  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(lowercaseSlug))
  const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("")

  return `${getLinkKeyPrefix(hostname)}#${hash}`
}

/** Builds the KV value of a domain. */
export function toKvDomain({
  id,
  hostname,
  verificationStatus,
  rootUrl,
  notFoundUrl,
}: RedirectDomain): RedirectDomain {
  return { id, hostname, verificationStatus, rootUrl, notFoundUrl }
}

/** Builds the KV value of a link. */
export function toKvLink({ id, domainId, destination, status }: KvLink): KvLink {
  return { id, domainId, destination, status }
}
