import type { DomainSetup } from "@slype/redirect"

/**
 * Domain setup for a self-hosted install. Caddy asks the TLS check before it issues a certificate,
 * so a change in the database is all it needs and nothing has to be pushed to it. The owner points
 * the hostname at their own server, so there is no fixed record and no state to report.
 */
export const caddyDomainSetup: DomainSetup = {
  async addDomain() {},
  async removeDomain() {},
  findRoutingRecord: () => null,
  findState: async () => null,
  findHostnames: async () => null,
}
