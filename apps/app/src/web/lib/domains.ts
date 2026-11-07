export type DomainCheck = "found" | "missing" | "unknown"

interface DomainState {
  verificationStatus: "pending" | "verified"
  isDnsLost: boolean
}

interface DomainStatus {
  label: string
  tone: "success" | "warning" | "danger"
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

/** What to say after a manual check that did not verify the domain. */
export function findCheckMessage(check: DomainCheck) {
  if (check === "found") {
    return
  }

  return check === "missing"
    ? "Wend can't find this TXT record yet. New records can take a few minutes to appear."
    : "The DNS lookup failed, so Wend learned nothing about the record. Try again in a minute."
}

/** Whether the text typed in the delete dialog names the domain. */
export function isHostnameConfirmed(typed: string, hostname: string) {
  return typed.trim().toLowerCase() === hostname.toLowerCase()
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
