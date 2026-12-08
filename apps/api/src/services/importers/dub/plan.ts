import { destinationSchema, slugSchema, tagNameSchema } from "@slype/core/links"
import type { DomainModel, LinkModel, TagModel } from "@slype/database/client"
import { sumBy } from "@underpin/utils"
import { z } from "zod"
import { parseHostname } from "../../../lib/hostname"
import { urlSchema } from "../../../orpc/routers/domains"
import { notesSchema } from "../../../orpc/routers/links"
import type { DubLink, DubSnapshot } from "./client"

// Dub keeps a domain's root URL and its click total on a link with this key.
export const ROOT_KEY = "_root"

const MAX_TAGS_PER_LINK = 50

// `importedClicks` is a Postgres `integer`.
const clicksSchema = z.number().int().nonnegative().max(2_147_483_647)

/** Runs a Dub link through the same rules as the link endpoints. */
const linkSchema = z.object({
  slug: slugSchema,
  destination: destinationSchema,
  notes: notesSchema,
  tags: z.array(tagNameSchema).max(MAX_TAGS_PER_LINK),
  clicks: clicksSchema,
  createdAt: z.iso.datetime({ offset: true }),
})

/** Dub features that Slype does not have, so a link that uses one behaves differently here. */
const UNSUPPORTED_FEATURES = {
  geoTargeting: link => Object.keys(link.geo ?? {}).length > 0,
  deviceTargeting: link => [link.ios, link.android].some(Boolean),
  cloaking: link => Boolean(link.rewrite),
  customPreview: link => Boolean(link.proxy),
  conversionTracking: link => Boolean(link.trackConversion),
  abTesting: link => Boolean(link.testVariants?.length),
  folder: link => Boolean(link.folderId),
} satisfies Record<string, (link: DubLink) => boolean>

type UnsupportedFeature = keyof typeof UNSUPPORTED_FEATURES

/** The rows in Slype that an import has to respect. */
export interface SlypeState {
  domains: Pick<
    DomainModel,
    "id" | "workspaceId" | "hostname" | "shared" | "rootUrl" | "notFoundUrl"
  >[]
  links: Pick<
    LinkModel,
    "id" | "workspaceId" | "domainId" | "slug" | "destination" | "status" | "importedClicks"
  >[]
  tags: Pick<TagModel, "id" | "name">[]
}

interface PlanOptions {
  snapshot: DubSnapshot
  state: SlypeState
  workspaceId: string | null // Null previews a workspace that does not exist yet.
  dashboardHostname?: string
}

interface DomainReport {
  hostname: string
  action: "create" | "update"
  activeLinks: number
  archivedLinks: number
  linkClicks: number
  rootClicks: number | null // Null when Dub returned no root link for the domain.
}

interface SkippedDomain {
  hostname: string
  reason: string
  links: number
  clicks: number
}

/** A link the report names and the reason: a collision, an invalid row or an archived import. */
interface ReportedLink {
  shortLink: string
  clicks: number
  reason: string
}

/** What an import did or would do. It holds no destinations, so it is safe to print or share. */
export interface ImportReport {
  workspace: { name: string; slug: string } | null
  dubRows: number
  domains: DomainReport[]
  skippedDomains: SkippedDomain[]
  links: { create: number; updateClicks: number; unchanged: number }
  tags: { create: number; existing: number }
  collisions: ReportedLink[]
  invalid: ReportedLink[]
  archived: ReportedLink[]
  repaired: string[] // Links whose destination needed rewriting to pass validation.
  unsupported: Partial<Record<UnsupportedFeature, string[]>>
  domainsWithoutRootUrl: string[]
}

interface PlannedDomain {
  id: string | null // Null on a domain the import creates.
  hostname: string
  importedClicks: number | null // Null leaves the stored total alone.
  rootUrl: string | null
  notFoundUrl: string | null
}

interface PlannedLink {
  hostname: string
  slug: string
  destination: string
  notes: string | null
  status: "active" | "archived"
  importedClicks: number
  createdAt: Date
  tags: string[]
}

export interface ImportPlan {
  domains: PlannedDomain[]
  tags: string[]
  newLinks: PlannedLink[]
  clickUpdates: { id: string; importedClicks: number }[]
  report: ImportReport
}

function getShortLink({ domain, key }: DubLink) {
  return `${domain}/${key}`
}

/** Identifies a link within Slype. Slugs match in any case, so the key folds the slug. */
export function getSlugKey(domainId: string, slug: string) {
  return `${domainId}/${slug.toLowerCase()}`
}

/** Dub sends an empty string for some empty fields, and the link endpoints refuse that. */
function nullIfEmpty(value: string | null | undefined) {
  if (!value) {
    return null
  }

  return value
}

function formatIssues(error: z.ZodError) {
  return error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join(" ")
}

/** Finds why a domain cannot be imported into this workspace, if anything stops it. */
function findDomainBlock(
  hostname: string,
  existing: SlypeState["domains"][number] | undefined,
  { workspaceId, dashboardHostname }: PlanOptions,
) {
  if (hostname === dashboardHostname) {
    return "This hostname serves the dashboard."
  }

  if (existing && (existing.shared || existing.workspaceId !== workspaceId)) {
    return "Another Slype workspace holds this hostname."
  }
}

/**
 * Dub stores some destinations that the link endpoints refuse, such as `https:/acme.com` with one
 * slash. Parsing with no base adds the slash. A browser may read the same value against the short
 * link's own address and go elsewhere, so the report lists these for a check by hand. Anything else
 * stays as it is, so the link endpoints' rules still decide.
 */
function getRepairedDestination(url: string) {
  const repaired = URL.parse(url)?.href

  return repaired && !destinationSchema.safeParse(url).success ? repaired : url
}

/**
 * Finds why a link imports as archived, if it does. Slype has no passwords or expiry, so a link with
 * either would become public and permanent. An expiry date still in the future counts too, because
 * Slype could not end the link on that date.
 */
function findArchiveReason(link: DubLink) {
  if (link.password) {
    return "Protected by a password on Dub, which Slype lacks."
  }

  if (link.expiresAt) {
    return "Has an expiry date on Dub, which Slype lacks."
  }

  if (link.disabledAt) {
    return "Disabled on Dub, where it goes to the not found URL."
  }

  if (link.archived) {
    return "Archived on Dub, where it keeps redirecting."
  }
}

/** Keeps the link with the most clicks when Dub holds slugs that differ only by case. */
function sortByClicks(links: DubLink[]) {
  return links.toSorted(
    (first, second) => second.clicks - first.clicks || first.id.localeCompare(second.id),
  )
}

/**
 * Decides what an import does, without touching anything. A rerun finds its own links by domain,
 * slug and destination, and replaces their totals. Nothing records which Dub link a Slype link came
 * from, so a link renamed or deleted in Slype looks new and comes back under its old slug.
 */
export function planImport(options: PlanOptions): ImportPlan {
  const { snapshot, state } = options
  const existingDomains = new Map(
    state.domains.map(domain => [domain.hostname.toLowerCase(), domain]),
  )
  const existingLinks = new Map(
    state.links.map(link => [getSlugKey(link.domainId, link.slug), link]),
  )
  const existingTags = new Set(state.tags.map(tag => tag.name))

  const domains: PlannedDomain[] = []
  const skippedDomains: SkippedDomain[] = []
  const domainReports = new Map<string, DomainReport>()
  const newLinks: PlannedLink[] = []
  const clickUpdates: ImportPlan["clickUpdates"] = []
  const collisions: ReportedLink[] = []
  const invalid: ReportedLink[] = []
  const archived: ReportedLink[] = []
  const repaired: string[] = []
  const unsupported: ImportReport["unsupported"] = {}
  const domainsWithoutRootUrl: string[] = []
  const tags = new Set<string>()
  let unchanged = 0

  function addTags(names: string[]) {
    for (const name of names) {
      if (!existingTags.has(name)) {
        tags.add(name)
      }
    }
  }

  for (const tag of snapshot.tags) {
    const parsed = tagNameSchema.safeParse(tag.name)

    if (parsed.success) {
      addTags([parsed.data])
    } else {
      invalid.push({
        shortLink: `tag ${tag.name}`,
        clicks: 0,
        reason: formatIssues(parsed.error),
      })
    }
  }

  // A link on a domain that Dub does not list belongs to a domain the user does not own.
  const ownedHostnames = new Set(snapshot.domains.map(domain => domain.slug.toLowerCase()))
  const unownedLinks = snapshot.links.filter(link => !ownedHostnames.has(link.domain.toLowerCase()))

  for (const hostname of new Set(unownedLinks.map(link => link.domain))) {
    const links = unownedLinks.filter(link => link.domain === hostname)

    skippedDomains.push({
      hostname,
      reason: "The Dub workspace does not own this domain.",
      links: links.length,
      clicks: sumBy(links, link => link.clicks),
    })
  }

  for (const dubDomain of snapshot.domains) {
    const rows = snapshot.links.filter(
      link => link.domain.toLowerCase() === dubDomain.slug.toLowerCase(),
    )
    const hostname = parseHostname(dubDomain.slug)
    const existing = hostname ? existingDomains.get(hostname) : undefined
    const block = hostname
      ? findDomainBlock(hostname, existing, options)
      : "This is not a public hostname."

    if (!hostname || block) {
      skippedDomains.push({
        hostname: dubDomain.slug,
        reason: block ?? "",
        links: rows.length,
        clicks: sumBy(rows, link => link.clicks),
      })
      continue
    }

    const root = rows.find(link => link.key === ROOT_KEY)
    const parsedRootClicks = clicksSchema.safeParse(root?.clicks)
    const rootClicks = parsedRootClicks.success ? parsedRootClicks.data : null

    if (root && !parsedRootClicks.success) {
      invalid.push({
        shortLink: `${hostname}/${ROOT_KEY}`,
        clicks: root.clicks,
        reason: formatIssues(parsedRootClicks.error),
      })
    }

    const report: DomainReport = {
      hostname,
      action: existing ? "update" : "create",
      activeLinks: 0,
      archivedLinks: 0,
      linkClicks: 0,
      rootClicks,
    }

    function parseDomainUrl(value: string | null | undefined, field: string) {
      const parsed = urlSchema.safeParse(nullIfEmpty(value))

      if (parsed.success) {
        return parsed.data ?? null
      }

      invalid.push({
        shortLink: `${hostname}/${field}`,
        clicks: 0,
        reason: formatIssues(parsed.error),
      })

      return null
    }

    // Values set in Slype win, so a rerun only fills in what is still empty.
    const rootUrl = existing?.rootUrl ?? parseDomainUrl(root?.url, ROOT_KEY)
    const notFoundUrl =
      existing?.notFoundUrl ?? parseDomainUrl(dubDomain.notFoundUrl, "notFoundUrl")

    if (!rootUrl) {
      domainsWithoutRootUrl.push(hostname)
    }

    domains.push({
      id: existing?.id ?? null,
      hostname,
      importedClicks: rootClicks,
      rootUrl,
      notFoundUrl,
    })
    domainReports.set(hostname, report)

    const seenSlugs = new Set<string>()

    for (const link of sortByClicks(rows.filter(row => row.key !== ROOT_KEY))) {
      const shortLink = getShortLink(link)
      const { clicks } = link
      const destination = getRepairedDestination(link.url)
      const parsed = linkSchema.safeParse({
        slug: link.key,
        destination,
        notes: nullIfEmpty(link.comments),
        tags: link.tags?.map(tag => tag.name) ?? [],
        clicks,
        createdAt: link.createdAt,
      })

      if (!parsed.success) {
        invalid.push({ shortLink, clicks, reason: formatIssues(parsed.error) })
        continue
      }

      if (destination !== link.url) {
        repaired.push(shortLink)
      }

      const slugKey = parsed.data.slug.toLowerCase()

      if (seenSlugs.has(slugKey)) {
        collisions.push({
          shortLink,
          clicks,
          reason: "Dub holds another link with this slug in a different case.",
        })
        continue
      }

      seenSlugs.add(slugKey)

      for (const [feature, isUsed] of Object.entries(UNSUPPORTED_FEATURES)) {
        if (isUsed(link)) {
          ;(unsupported[feature as UnsupportedFeature] ??= []).push(shortLink)
        }
      }

      const archiveReason = findArchiveReason(link)
      const current = existing && existingLinks.get(getSlugKey(existing.id, slugKey))

      if (current?.status === "blocked") {
        collisions.push({ shortLink, clicks, reason: "A blocked Slype link holds this slug." })
        continue
      }

      if (current && current.destination !== parsed.data.destination) {
        collisions.push({
          shortLink,
          clicks,
          reason: "A Slype link holds this slug with another destination.",
        })
        continue
      }

      if (current && current.workspaceId !== options.workspaceId) {
        collisions.push({ shortLink, clicks, reason: "Another workspace's link holds this slug." })
        continue
      }

      report.linkClicks += clicks
      report[archiveReason ? "archivedLinks" : "activeLinks"] += 1

      if (archiveReason) {
        archived.push({ shortLink, clicks, reason: archiveReason })
      }

      if (current) {
        if (current.importedClicks === clicks) {
          unchanged += 1
        } else {
          clickUpdates.push({ id: current.id, importedClicks: clicks })
        }

        continue
      }

      addTags(parsed.data.tags)
      newLinks.push({
        hostname,
        slug: parsed.data.slug,
        destination: parsed.data.destination,
        notes: parsed.data.notes,
        status: archiveReason ? "archived" : "active",
        importedClicks: clicks,
        createdAt: new Date(link.createdAt),
        tags: [...new Set(parsed.data.tags)],
      })
    }
  }

  return {
    domains,
    tags: [...tags],
    newLinks,
    clickUpdates,
    report: {
      workspace: snapshot.workspace && {
        name: snapshot.workspace.name,
        slug: snapshot.workspace.slug,
      },
      dubRows: snapshot.links.length,
      domains: [...domainReports.values()],
      skippedDomains,
      links: { create: newLinks.length, updateClicks: clickUpdates.length, unchanged },
      tags: { create: tags.size, existing: existingTags.size },
      collisions,
      invalid,
      archived,
      repaired,
      unsupported,
      domainsWithoutRootUrl,
    },
  }
}
