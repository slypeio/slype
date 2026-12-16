import { API_KEY_SCOPES } from "@slype/core/api-keys"
import { tagColorSchema } from "@slype/core/links"
import { DomainVerificationStatus, LinkStatus } from "@slype/database/client"
import { z } from "zod"

export const workspaceAccess = z.object({
  id: z.uuid(),
  name: z.string(),
  scopes: z.array(z.enum(API_KEY_SCOPES)),
  domainId: z.uuid().nullable().describe("Null allows access across domains in this workspace."),
})

const tag = z.object({ id: z.uuid(), name: z.string(), color: tagColorSchema })
export const tagResponse = tag.extend({ workspaceId: z.uuid(), createdAt: z.date() })

export const linkResponse = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  domainId: z.uuid(),
  hostname: z.string(),
  isSharedDomain: z.boolean(),
  slug: z.string(),
  destination: z.string(),
  notes: z.string().nullable(),
  status: z.enum(LinkStatus),
  importedClicks: z.number(),
  createdAt: z.date(),
  updatedAt: z.date(),
  tags: z.array(tag),
})

export const linkPage = z.object({
  items: z.array(linkResponse.extend({ clicks: z.number(), dailyClicks: z.array(z.number()) })),
  total: z.number(),
  page: z.number(),
  perPage: z.number(),
  pageCount: z.number(),
})

export const domainSummary = z.object({
  id: z.uuid(),
  hostname: z.string(),
  verificationStatus: z.enum(DomainVerificationStatus),
  shared: z.boolean(),
})

const dnsRecord = z.object({ type: z.string(), name: z.string(), value: z.string() })
export const domainResponse = domainSummary.omit({ shared: true }).extend({
  createdAt: z.date(),
  verifiedAt: z.date().nullable(),
  lastCheckedAt: z.date().nullable(),
  isDnsLost: z.boolean(),
  rootUrl: z.string().nullable(),
  notFoundUrl: z.string().nullable(),
  record: dnsRecord,
  routing: z
    .object({
      record: dnsRecord,
      status: z.enum(DomainVerificationStatus).nullable(),
      detail: z.string().nullable(),
    })
    .nullable(),
})

const breakdown = z.array(z.object({ value: z.string().nullable(), clicks: z.number() }))
const linkSummary = linkResponse.pick({ hostname: true, slug: true, destination: true })
export const workspaceStats = z.object({
  lifetimeClicks: z.number(),
  importedClicks: z.number(),
  clicks: z.number(),
  previousClicks: z.number(),
  from: z.iso.date(),
  to: z.iso.date(),
  timeZone: z.string(),
  timeline: z.array(z.object({ date: z.iso.date(), clicks: z.number() })),
  links: z.array(linkSummary.extend({ id: z.uuid(), clicks: z.number() })),
  countries: breakdown,
  devices: breakdown,
  browsers: breakdown,
  referrers: breakdown,
})

export const linkStats = workspaceStats.extend({ link: linkSummary.extend({ domainId: z.uuid() }) })
export const domainStats = workspaceStats.extend({
  domain: domainSummary.pick({ hostname: true, shared: true }),
})
