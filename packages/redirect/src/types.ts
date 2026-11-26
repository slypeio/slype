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

/** A DNS record the owner of a hostname publishes. */
export interface DnsRecord {
  type: string
  name: string
  value: string
}

/**
 * What the server that terminates TLS reports for a hostname. `verified` means it serves the
 * hostname with a certificate. `missing` means it has no entry for the hostname at all.
 */
export interface DomainSetupState {
  status: DomainVerificationStatus | "missing"
  // The provider's own words for a pending hostname, such as a validation error.
  detail: string | null
}

/** Connects a hostname to the server that terminates its TLS. */
export interface DomainSetup {
  addDomain(hostname: string): Promise<void>
  removeDomain(hostname: string): Promise<void>
  /** The record that points the hostname at the server, or null when the server has no fixed name. */
  findRoutingRecord(hostname: string): DnsRecord | null
  /** Asks the server about the hostname. Null means the setup has nothing to report. */
  findState(hostname: string): Promise<DomainSetupState | null>
  /**
   * Every hostname the server holds, so a removal that failed can be retried. Null when the server
   * keeps no list of its own, as with Caddy.
   */
  findHostnames(): Promise<string[] | null>
}

/** Keeps the runtime alive for a task that outlives the response, like `waitUntil` on a Worker. */
export type WaitUntil = (task: Promise<unknown>) => void
