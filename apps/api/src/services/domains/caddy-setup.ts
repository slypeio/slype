import type { DomainSetup } from "@slype/redirect"

/**
 * Domain setup for a self-hosted install. Caddy asks the TLS check before it issues a certificate,
 * so a change in the database is all it needs and nothing has to be pushed to it.
 */
export const caddyDomainSetup: DomainSetup = {
  async addDomain() {},
  async removeDomain() {},
}
