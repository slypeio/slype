import type { DomainSetup } from "@slype/redirect"
import { caddyDomainSetup } from "./caddy-setup"
import { createCloudflareDomainSetup } from "./cloudflare-setup"

interface DomainSetupSettings {
  apiToken?: string
  zoneId?: string
  cnameTarget?: string
}

/**
 * Picks Cloudflare for SaaS when all three settings are present, and Caddy otherwise. A partial set
 * is a mistake worth a warning, but never a boot error: the install still serves its domains.
 */
export function createDomainSetup({
  apiToken,
  zoneId,
  cnameTarget,
}: DomainSetupSettings): DomainSetup {
  if (apiToken && zoneId && cnameTarget) {
    return createCloudflareDomainSetup({ apiToken, zoneId, cnameTarget })
  }

  if (apiToken || zoneId || cnameTarget) {
    console.warn(
      "Custom domains use Caddy, because Cloudflare for SaaS needs CLOUDFLARE_SAAS_API_TOKEN, CLOUDFLARE_SAAS_ZONE_ID and CLOUDFLARE_SAAS_CNAME_TARGET",
    )
  }

  return caddyDomainSetup
}
