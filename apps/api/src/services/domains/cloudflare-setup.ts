import type { DomainSetup, DomainSetupState } from "@slype/redirect"
import { z } from "zod"

const API_URL = "https://api.cloudflare.com/client/v4"
const REQUEST_TIMEOUT_MS = 10_000

const DELETED_STATUSES = new Set(["pending_deletion", "deleted"])

/** The only way this setup reaches Cloudflare, so tests can answer for it. */
type CloudflareFetch = (url: string, init: RequestInit) => Promise<Response>

interface CloudflareSetupOptions {
  apiToken: string
  zoneId: string
  // The hostname every custom domain points its CNAME at, such as `cname.slype.link`.
  cnameTarget: string
  fetch?: CloudflareFetch
}

/**
 * A failed call to Cloudflare. It carries no cause, because the error a failed `fetch` throws can
 * quote the request, and the request holds the API token.
 */
export class CloudflareApiError extends Error {
  override name = "CloudflareApiError"
}

const envelopeSchema = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.number(), message: z.string() })).default([]),
  result: z.unknown(),
})

const customHostnameSchema = z.object({
  id: z.string(),
  hostname: z.string(),
  status: z.string(),
  verification_errors: z.array(z.string()).nullish(),
  ssl: z
    .object({
      status: z.string(),
      validation_errors: z.array(z.object({ message: z.string() })).nullish(),
    })
    .nullish(),
})

type CustomHostname = z.infer<typeof customHostnameSchema>

/** A hostname on its way out is gone for every purpose here: it serves nothing and needs no delete. */
function isLive({ status }: CustomHostname) {
  return !DELETED_STATUSES.has(status)
}

function describeStatus(status: string) {
  return status.replaceAll("_", " ")
}

/**
 * Cloudflare reports the hostname and its certificate separately, and a domain is ready only when
 * both are active. Anything else is pending, with Cloudflare's first error as the reason.
 */
function mapCustomHostname(customHostname: CustomHostname): DomainSetupState {
  const { status, ssl, verification_errors } = customHostname
  const sslStatus = ssl?.status ?? "initializing"

  if (status === "active" && sslStatus === "active") {
    return { status: "verified", detail: null }
  }

  const error = verification_errors?.[0] ?? ssl?.validation_errors?.[0]?.message

  return {
    status: "pending",
    detail:
      error ?? `Hostname ${describeStatus(status)}, certificate ${describeStatus(sslStatus)}.`,
  }
}

/**
 * Domain setup for the cloud instance, through Cloudflare for SaaS. Each verified domain is a custom
 * hostname on one zone, and Cloudflare validates it over HTTP once the owner's CNAME reaches the
 * target. It needs an API token with the zone's SSL and Certificates Write permission.
 */
export function createCloudflareDomainSetup({
  apiToken,
  zoneId,
  cnameTarget,
  fetch: cloudflareFetch = fetch,
}: CloudflareSetupOptions): DomainSetup {
  const hostnamesUrl = `${API_URL}/zones/${encodeURIComponent(zoneId)}/custom_hostnames`

  async function request(url: string, init: { method: string; body?: unknown }) {
    let response: Response

    try {
      response = await cloudflareFetch(url, {
        method: init.method,
        headers: {
          Authorization: `Bearer ${apiToken}`,
          ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch {
      throw new CloudflareApiError(`Could not reach Cloudflare for ${init.method} ${url}`)
    }

    const envelope = envelopeSchema.safeParse(await response.json().catch(() => null))

    if (!envelope.success) {
      throw new CloudflareApiError(`Cloudflare answered ${response.status} with no API response`)
    }

    if (!response.ok || !envelope.data.success) {
      const reasons = envelope.data.errors.map(({ code, message }) => `${code} ${message}`)

      throw new CloudflareApiError(
        `Cloudflare answered ${response.status}: ${reasons.join(", ") || "no reason given"}`,
      )
    }

    return envelope.data
  }

  /** Cloudflare's filter can match more than one name, so the exact matches are picked here. */
  async function getCustomHostnames(hostname: string) {
    const query = new URLSearchParams({ hostname })
    const { result } = await request(`${hostnamesUrl}?${query}`, { method: "GET" })
    const parsed = z.array(customHostnameSchema).safeParse(result)

    if (!parsed.success) {
      throw new CloudflareApiError("Cloudflare listed custom hostnames in an unknown shape")
    }

    return parsed.data.filter(entry => entry.hostname.toLowerCase() === hostname.toLowerCase())
  }

  async function findCustomHostname(hostname: string) {
    return (await getCustomHostnames(hostname)).find(isLive)
  }

  function createCustomHostname(hostname: string) {
    return request(hostnamesUrl, {
      method: "POST",
      body: { hostname, ssl: { method: "http", type: "dv" } },
    })
  }

  return {
    async addDomain(hostname) {
      if (await findCustomHostname(hostname)) {
        return
      }

      try {
        await createCustomHostname(hostname)
      } catch (error) {
        const matches = await getCustomHostnames(hostname)

        // Another check may have created it in the meantime, which is the outcome this call wants.
        if (matches.some(isLive)) {
          return
        }

        // Cloudflare refuses a new hostname while it still holds a deleted one with the same name.
        if (matches.length === 0) {
          throw error
        }

        for (const { id } of matches) {
          await request(`${hostnamesUrl}/${encodeURIComponent(id)}`, { method: "DELETE" })
        }

        await createCustomHostname(hostname)
      }
    },

    async removeDomain(hostname) {
      const customHostname = await findCustomHostname(hostname)

      if (customHostname) {
        await request(`${hostnamesUrl}/${encodeURIComponent(customHostname.id)}`, {
          method: "DELETE",
        })
      }
    },

    findRoutingRecord: hostname => ({
      type: "CNAME",
      name: hostname.toLowerCase(),
      value: cnameTarget,
    }),

    async findState(hostname) {
      const customHostname = await findCustomHostname(hostname)

      return customHostname
        ? mapCustomHostname(customHostname)
        : { status: "missing", detail: null }
    },
  }
}
