export type DomainCheck = "found" | "missing" | "unknown"

interface DomainState {
  verificationStatus: "pending" | "verified"
  isDnsLost: boolean
}

interface DomainStatus {
  label: string
  tone: "neutral" | "success" | "warning" | "danger"
}

/** What a domain's badge says. A lost record outranks plain pending, because links have stopped. */
export function getDomainStatus({ verificationStatus, isDnsLost }: DomainState): DomainStatus {
  if (verificationStatus === "verified") {
    return { label: "Verified", tone: "success" }
  }

  return isDnsLost
    ? { label: "DNS record lost", tone: "danger" }
    : { label: "Pending", tone: "warning" }
}

/**
 * What a routing badge says, from the TLS server's report. A pending domain has no report yet,
 * because the hostname reaches the TLS server only once it is verified.
 */
export function getRoutingStatus(status: "pending" | "verified" | null): DomainStatus {
  if (status === "verified") {
    return { label: "Active", tone: "success" }
  }

  return status === "pending"
    ? { label: "Pending", tone: "warning" }
    : { label: "Not started", tone: "neutral" }
}

/** What to say after a manual check that did not verify the domain. */
export function findCheckMessage(check: DomainCheck) {
  if (check === "found") {
    return
  }

  return check === "missing"
    ? "Slype can't find this TXT record yet. New records can take a few minutes to appear."
    : "The DNS lookup failed, so Slype learned nothing about the record. Try again in a minute."
}

interface DomainName {
  id: string
  hostname: string
}

/** What an API key may reach. A limit to an unknown domain must never read as every domain. */
export function getKeyLimitLabel(domainId: string | null, domains: DomainName[]) {
  if (domainId === null) {
    return "All domains"
  }

  return domains.find(({ id }) => id === domainId)?.hostname ?? "One domain"
}
