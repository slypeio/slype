export type DomainVerificationStatus = "pending" | "verified"

export type LinkStatus = "active" | "archived" | "blocked"

export interface RedirectDomain {
  id: string
  hostname: string
  verificationStatus: DomainVerificationStatus
  rootUrl: string | null
  notFoundUrl: string | null
}

export interface RedirectLink {
  id: string
  destination: string
  status: LinkStatus
}

/** One click, as stored. It has no IP field, because raw IP addresses are never stored. */
export interface ClickEvent {
  linkId: string | null // Null on a click on the domain's root URL.
  domainId: string
  clickedAt: Date
  country: string | null
  device: string | null
  browser: string | null
  referrer: string | null
  isBot: boolean
}

/** Finds what a request points at. Hostnames and slugs match in any case. */
export interface LinkLookup {
  findDomain(hostname: string): Promise<RedirectDomain | null>
  findLink(domain: RedirectDomain, slug: string): Promise<RedirectLink | null>
}

/** Stores clicks. The handler calls `record` after the response, and never waits for it. */
export interface ClickStorage {
  record(click: ClickEvent): void | Promise<void>
}

/**
 * Finds the country a request came from. It takes the request, so the IP address stays inside the
 * adapter and never reaches a click. A Worker can read the country its platform already resolved.
 * It returns an uppercase ISO 3166-1 alpha-2 code, or null when the country is unknown.
 */
export interface CountryLookup {
  findCountry(request: Request): string | null
}

/** Connects a hostname to the server that terminates its TLS. */
export interface DomainSetup {
  addDomain(hostname: string): Promise<void>
  removeDomain(hostname: string): Promise<void>
}

/** Keeps the runtime alive for a task that outlives the response, like `waitUntil` on a Worker. */
export type WaitUntil = (task: Promise<unknown>) => void
