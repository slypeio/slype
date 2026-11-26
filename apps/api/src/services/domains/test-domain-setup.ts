import type { DomainSetup, DomainSetupState } from "@slype/redirect"

/**
 * A TLS server held in memory that reports a state for each hostname, the way Cloudflare for SaaS
 * does. A hostname it was given starts pending. Set `failure` to make every call throw, or
 * `addFailure` to refuse only new hostnames, the way Cloudflare refuses a prohibited one.
 */
export function createFakeDomainSetup() {
  const states = new Map<string, DomainSetupState>()
  const state = {
    failure: undefined as string | undefined,
    addFailure: undefined as string | undefined,
  }

  function failIfBroken() {
    if (state.failure) {
      throw new Error(state.failure)
    }
  }

  const setup: DomainSetup = {
    async addDomain(hostname) {
      failIfBroken()

      if (state.addFailure) {
        throw new Error(state.addFailure)
      }

      states.set(hostname, {
        status: "pending",
        detail: "Hostname pending, certificate initializing.",
      })
    },
    async removeDomain(hostname) {
      failIfBroken()
      states.delete(hostname)
    },
    findRoutingRecord: hostname => ({
      type: "CNAME",
      name: hostname,
      value: "cname.slype.example",
    }),
    async findState(hostname) {
      failIfBroken()

      return states.get(hostname) ?? { status: "missing", detail: null }
    },
    async findHostnames() {
      failIfBroken()

      return [...states.keys()]
    },
  }

  return { setup, states, state }
}
