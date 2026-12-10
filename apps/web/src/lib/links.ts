import type { InferRouterOutputs } from "@orpc/server"
import {
  destinationSchema,
  LINK_LIST_MAX_PAGE,
  LINK_NOTES_MAX_LENGTH,
  LINK_SORTS,
  slugSchema,
} from "@slype/core/links"
import { formatCount } from "@underpin/utils"
import type { AppRouter } from "api/orpc"
import { z } from "zod"

type Outputs = InferRouterOutputs<AppRouter>

export type LinkItem = Outputs["links"]["list"]["items"][number]
export type TagItem = Outputs["tags"]["list"][number]
export type DomainItem = Outputs["domains"]["list"][number]
/** A domain a link can go on: one of the workspace's own, or a shared one. */
export type DomainChoice = Pick<DomainItem, "id" | "hostname" | "verificationStatus">

/** What a link's rules need to know, so a row and a form read them the same way. */
type LinkRules = Pick<LinkItem, "status" | "isSharedDomain">

/** Rows on a page of the link list, which the table's footer counts by too. */
export const LINKS_PER_PAGE = 25

export const LINK_STATUSES = { active: "Active", archived: "Archived", blocked: "Blocked" } as const

const BLOCKED_REASON = "A blocked link cannot change."
const PERMANENT_SLUG_REASON = "A slug on a shared domain is permanent."

const idFilter = z.uuid().optional().catch(undefined)

const linkFiltersSchema = z.object({
  search: z.string().trim().min(1).max(200).optional().catch(undefined),
  domainId: idFilter,
  tagId: idFilter,
  status: z.enum(["active", "archived", "blocked"]).optional().catch(undefined),
})

export type LinkFilters = z.infer<typeof linkFiltersSchema>

/**
 * The column the list sorts by and its direction. Each is left out of the URL while it is the
 * default, the newest link first, so a missing `order` reads as descending.
 */
const linkOrderSchema = z.object({
  sort: z.enum(LINK_SORTS).optional().catch(undefined),
  order: z.enum(["asc", "desc"]).optional().catch(undefined),
})

export type LinkOrder = z.infer<typeof linkOrderSchema>

/** Page 1 is left out of the URL, so `?page=` names only a later page. */
const linkSearchSchema = linkFiltersSchema.extend({
  ...linkOrderSchema.shape,
  page: z.coerce.number().int().min(2).max(LINK_LIST_MAX_PAGE).optional().catch(undefined),
})

export type LinkSearch = z.infer<typeof linkSearchSchema>

/** Reads the URL. A value someone edited by hand drops out instead of failing. */
export function parseLinkSearch(search: Record<string, unknown>) {
  return linkSearchSchema.parse(search)
}

/**
 * Whether the URL names a page the list cannot read (`?page=1`, `?page=abc`, a page past the API's
 * last), to drop it.
 */
export function hasUnreadablePage(raw: Record<string, unknown>, search: LinkSearch) {
  return "page" in raw && search.page === undefined
}

/**
 * Drops a domain or tag filter this workspace does not have, which an old URL can name, so the
 * selects and the list agree. A list that has not loaded yet keeps its filter.
 */
export function getKnownFilters(
  filters: LinkFilters,
  domains: DomainChoice[] | undefined,
  tags: TagItem[] | undefined,
): LinkFilters {
  const { domainId, tagId } = filters

  return {
    ...filters,
    domainId: !domains || domains.some(domain => domain.id === domainId) ? domainId : undefined,
    tagId: !tags || tags.some(tag => tag.id === tagId) ? tagId : undefined,
  }
}

/**
 * The table's filters, one list per field, built from filters `getKnownFilters` cleaned up, so a
 * facet change never carries an unknown ID from an old URL along with it.
 */
export function getTableFilters({ domainId, tagId, status }: LinkFilters) {
  return {
    domainId: domainId ? [domainId] : [],
    tagId: tagId ? [tagId] : [],
    status: status ? [status] : [],
  }
}

export function hasLinkFilters({ search, domainId, tagId, status }: LinkFilters) {
  return [search, domainId, tagId, status].some(Boolean)
}

/** The link as people see it, with no scheme. */
export function getLinkLabel({ hostname, slug }: Pick<LinkItem, "hostname" | "slug">) {
  return `${hostname}/${slug}`
}

/** Custom domains serve HTTPS through Caddy, so a short link always uses it. */
export function getShortUrl(link: Pick<LinkItem, "hostname" | "slug">) {
  return `https://${getLinkLabel(link)}`
}

/**
 * A destination as a row shows it: the full URL without the scheme, a leading www or a trailing
 * slash. The query stays, since a ref or campaign tag often tells two links apart.
 */
export function getDestinationLabel(destination: string) {
  const url = URL.parse(destination)

  if (!url) {
    return destination
  }

  const label = `${url.host.replace(/^www\./, "")}${url.pathname}${url.search}${url.hash}`

  return label.replace(/\/$/, "")
}

export function formatLinkCount(count: number) {
  return formatCount(count, "link")
}

/**
 * Says why each action is unavailable, with `undefined` for one that runs. A blocked link refuses
 * every write, and a link on a shared domain keeps its slug for good, so it can only be archived.
 */
export function getLinkLimits({ status, isSharedDomain }: LinkRules) {
  if (status === "blocked") {
    return {
      edit: BLOCKED_REASON,
      archive: BLOCKED_REASON,
      delete: BLOCKED_REASON,
      slug: BLOCKED_REASON,
    }
  }

  const permanent = isSharedDomain ? PERMANENT_SLUG_REASON : undefined

  return {
    edit: undefined,
    archive: undefined,
    delete: permanent && `${permanent} Archive the link instead.`,
    slug: permanent,
  }
}

/** What a visitor gets from a link that no longer redirects. An active link needs no note. */
export function findLinkStatusNote(status: LinkItem["status"]) {
  switch (status) {
    case "active":
      return

    case "archived":
      return "Visitors get this domain's 404 page."

    case "blocked":
      return "Visitors get a 410 page. This link cannot change."
  }
}

/**
 * Whether the workspace has nowhere to put a link: no domain of its own and no shared one. A list
 * that has not loaded yet counts as having one, so the button does not flash disabled.
 */
export function hasNoLinkDomain(domains: DomainChoice[] | undefined) {
  return domains?.length === 0
}

/**
 * The domain a new link starts on: the filtered one, else the first one that serves links.
 * `domains.listForLinks` lists the workspace's own domains first, so a verified own domain wins
 * over a shared one.
 */
export function getDefaultDomainId(domains: DomainChoice[], filteredDomainId?: string) {
  const filtered = domains.find(domain => domain.id === filteredDomainId)
  const verified = domains.find(domain => domain.verificationStatus === "verified")

  return (filtered ?? verified ?? domains[0])?.id ?? ""
}

/**
 * The domains a link form offers, by ID. A link's own domain is added, because the list leaves out a
 * shared domain that is not verified.
 */
export function getDomainOptions(domains: DomainChoice[], link?: LinkItem) {
  const options = Object.fromEntries(domains.map(({ id, hostname }) => [id, hostname]))

  return link ? { ...options, [link.domainId]: link.hostname } : options
}

/** A `pending` domain serves nothing, so a link on one exists but does not redirect yet. */
export function isDomainPending(domains: DomainChoice[], domainId: string) {
  return domains.find(domain => domain.id === domainId)?.verificationStatus === "pending"
}

function createLinkFormSchema(slug: z.ZodType<string, string>) {
  return z.object({
    domainId: z.string().min(1, "Pick a domain."),
    slug,
    destination: destinationSchema,
    notes: z.string().trim().max(LINK_NOTES_MAX_LENGTH, "Use at most 2,000 characters."),
    tagIds: z.array(z.string()),
  })
}

/** A new link may leave the slug empty, and the server then generates one. */
export const newLinkFormSchema = createLinkFormSchema(z.union([z.literal(""), slugSchema]))

export const editLinkFormSchema = createLinkFormSchema(slugSchema)

export type LinkFormValues = z.input<typeof newLinkFormSchema>

function compareTagNames(a: TagItem, b: TagItem) {
  return a.name.localeCompare(b.name)
}

/** The comparison behind each sortable column of the tag list. */
const TAG_COMPARES: Record<string, (a: TagItem, b: TagItem) => number> = {
  tag: compareTagNames,
  links: (a, b) => a.linkCount - b.linkCount,
  createdAt: (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
}

/**
 * The tag list in the order its table asks for. The API sends every tag at once, so the table
 * sorts them here. Ties fall back to the name, A to Z.
 */
export function sortTags(tags: TagItem[], sort: { id: string; desc: boolean } | undefined) {
  const compare = sort && TAG_COMPARES[sort.id]

  if (!compare) {
    return tags
  }

  const direction = sort.desc ? -1 : 1

  return tags.toSorted((a, b) => direction * compare(a, b) || compareTagNames(a, b))
}

/** Leaves out tags deleted since the form opened. Before the tags load, nothing can be known. */
export function getKnownTagIds(tagIds: string[], tags: TagItem[] | undefined) {
  return tags ? tagIds.filter(tagId => tags.some(tag => tag.id === tagId)) : tagIds
}

export function getLinkFormValues(link: LinkItem): LinkFormValues {
  return {
    domainId: link.domainId,
    slug: link.slug,
    destination: link.destination,
    notes: link.notes ?? "",
    tagIds: link.tags.map(tag => tag.id),
  }
}

/** Builds the fields both writes share. A cleared note becomes null, as the API wants. */
function getLinkContent({ destination, notes, tagIds }: LinkFormValues) {
  return {
    destination,
    notes: notes.trim() || null,
    tagIds,
  }
}

export function getNewLinkInput(values: LinkFormValues) {
  return {
    ...getLinkContent(values),
    domainId: values.domainId,
    slug: values.slug || undefined,
  }
}

/** Leaves the slug out when it is unchanged, so a permanent slug is never sent back. */
export function getLinkUpdateInput(link: LinkItem, values: LinkFormValues) {
  return {
    ...getLinkContent(values),
    linkId: link.id,
    slug: values.slug === link.slug ? undefined : values.slug,
  }
}
