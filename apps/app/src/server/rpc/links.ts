import { randomInt } from "node:crypto"
import { ORPCError } from "@orpc/server"
import { type LinkModel, LinkStatus, type Prisma } from "@wend/database/client"
import { z } from "zod"
import {
  type Access,
  accessProcedure,
  createTextSchema,
  isForeignKeyConflict,
  isUniqueConflict,
  requireAccess,
  requireDomainAccess,
  workspaceInput,
} from "~/server/rpc/procedures"

const MAX_PAGE_SIZE = 100
const GENERATED_SLUG_LENGTH = 7
const GENERATED_SLUG_ATTEMPTS = 5

// Lowercase only, because slugs compare without case.
const GENERATED_SLUG_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"

const linkInclude = {
  domain: { select: { hostname: true, shared: true } },
  tags: { select: { tag: { select: { id: true, name: true } } } },
} as const

type LinkWithRelations = Prisma.LinkGetPayload<{ include: typeof linkInclude }>

interface OutboxLink extends Pick<LinkModel, "id" | "destination" | "status" | "slug"> {
  domain: { hostname: string }
}

// Paths that other services read from a domain. On a shared domain, a workspace that claimed one
// would speak for every workspace there.
const SHARED_DOMAIN_RESERVED_SLUGS = new Set([
  "ads.txt",
  "app-ads.txt",
  "apple-app-site-association",
  "crossdomain.xml",
  "favicon.ico",
  "humans.txt",
  "robots.txt",
  "security.txt",
  "sitemap.xml",
])

// A slug with a `.` or `..` segment could never match, because URL parsing removes those segments.
export const slugSchema = z
  .string()
  .max(255)
  .regex(
    /^[\p{L}\p{N}_.~-]+(\/[\p{L}\p{N}_.~-]+)*$/u,
    "Use letters, numbers, `-`, `_`, `.`, `~` and single inner slashes.",
  )
  .refine(
    slug => slug.split("/").every(segment => segment !== "." && segment !== ".."),
    "A slug cannot have `.` or `..` as a path segment.",
  )
  // A redirect here could answer a certificate challenge for the domain.
  .refine(
    slug => slug.split("/")[0]?.toLowerCase() !== ".well-known",
    "A slug cannot start with `.well-known`.",
  )

// The transform stores what the redirect sends, and removes characters that URL parsing drops.
export const destinationSchema = z
  .url({ protocol: /^https?$/ })
  .max(4096)
  // Credentials let a link show a trusted name, as in `https://bank.com@evil.com`.
  .refine(url => {
    const parsed = URL.parse(url)

    return !parsed?.username && !parsed?.password
  }, "Remove the username and password from the URL.")
  .transform(url => new URL(url).href)

export const titleSchema = createTextSchema(200).nullable()
export const notesSchema = createTextSchema(2000).nullable()

const tagIdsSchema = z
  .array(z.uuid())
  .max(50)
  .transform(tagIds => [...new Set(tagIds)])

const linkInput = workspaceInput.extend({ linkId: z.uuid() })

/** `contains` becomes a LIKE pattern, so these characters would otherwise act as wildcards. */
function escapeLikePattern(text: string) {
  return text.replace(/[\\%_]/g, "\\$&")
}

function generateSlug() {
  return Array.from(
    { length: GENERATED_SLUG_LENGTH },
    () => GENERATED_SLUG_ALPHABET[randomInt(GENERATED_SLUG_ALPHABET.length)],
  ).join("")
}

function createSlugConflictError() {
  return new ORPCError("CONFLICT", { message: "That slug is taken on this domain." })
}

/** For a domain or tag deleted after its check passed, which only the database can catch. */
function createStaleReferenceError() {
  return new ORPCError("FORBIDDEN", {
    message: "That domain or tag is no longer in this workspace.",
  })
}

/** Slugs on a shared domain are never reused, so a link there can only be archived. */
function createSharedSlugError() {
  return new ORPCError("FORBIDDEN", {
    message: "A slug on a shared domain is permanent. Archive the link instead.",
  })
}

function serializeLink({ domain, tags, ...link }: LinkWithRelations) {
  return { ...link, hostname: domain.hostname, tags: tags.map(({ tag }) => tag) }
}

/** Loads a link in the workspace. Another workspace's link looks the same as a missing one. */
async function getLink(db: Prisma.TransactionClient, access: Access, linkId: string) {
  const link = await db.link.findFirst({
    where: { id: linkId, workspaceId: access.workspace.id },
    include: linkInclude,
  })

  if (!link) {
    throw new ORPCError("NOT_FOUND", { message: "That link does not exist." })
  }

  requireDomainAccess(access, link.domainId)

  return link
}

/**
 * Locks and loads a link for a write, so call it first in a transaction. Without the lock, an
 * overlapping write could change the row after this read. A blocked link stays as it is, so its
 * owner cannot undo the block.
 */
async function getWritableLink(db: Prisma.TransactionClient, access: Access, linkId: string) {
  await db.$queryRaw`
    SELECT id FROM "Link" WHERE id = ${linkId} AND "workspaceId" = ${access.workspace.id} FOR UPDATE
  `

  const link = await getLink(db, access, linkId)

  if (link.status === "blocked") {
    throw new ORPCError("FORBIDDEN", { message: "This link is blocked and cannot change." })
  }

  return link
}

/** Checks that a domain can hold this workspace's links: its own, or a shared one. */
async function requireLinkDomain(db: Prisma.TransactionClient, access: Access, domainId: string) {
  requireDomainAccess(access, domainId)

  const domain = await db.domain.findFirst({
    where: { id: domainId, OR: [{ workspaceId: access.workspace.id }, { shared: true }] },
  })

  if (!domain) {
    throw new ORPCError("FORBIDDEN", { message: "That domain is not in this workspace." })
  }

  return domain
}

async function requireWorkspaceTags(
  db: Prisma.TransactionClient,
  { workspace }: Access,
  tagIds: string[],
) {
  const count = await db.tag.count({ where: { id: { in: tagIds }, workspaceId: workspace.id } })

  if (count !== tagIds.length) {
    throw new ORPCError("FORBIDDEN", { message: "Those tags are not all in this workspace." })
  }
}

/** The row that queues a link for KV. Keys are lowercase, as hostnames and slugs ignore case. */
export function getUpsertOutboxData(link: OutboxLink) {
  const { id, destination, status } = link

  return {
    action: "upsert",
    hostname: link.domain.hostname.toLowerCase(),
    slug: link.slug.toLowerCase(),
    payload: { id, destination, status },
  } satisfies Prisma.OutboxCreateManyInput
}

function queueUpsert(db: Prisma.TransactionClient, link: LinkWithRelations) {
  return db.outbox.create({ data: getUpsertOutboxData(link) })
}

function queueDelete(db: Prisma.TransactionClient, hostname: string, slug: string) {
  return db.outbox.create({
    data: { action: "delete", hostname: hostname.toLowerCase(), slug: slug.toLowerCase() },
  })
}

const list = accessProcedure
  .route({ method: "GET", path: "/workspaces/{workspaceId}/links" })
  .input(
    workspaceInput.extend({
      domainId: z.uuid().optional(),
      tagId: z.uuid().optional(),
      status: z.enum(LinkStatus).optional(),
      search: createTextSchema(200).optional(),
      cursor: z.uuid().optional(),
      limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(50),
    }),
  )
  .use(requireAccess({ role: "member", scope: "links:read" }))
  .handler(async ({ context, input }) => {
    const { cursor, domainId, limit, search, status, tagId } = input

    if (domainId) {
      requireDomainAccess(context, domainId)
    }

    // `citext` columns stay case-sensitive under `contains`, so every field sets the mode.
    const contains = {
      contains: search && escapeLikePattern(search),
      mode: "insensitive",
    } as const

    // IDs are UUIDv7, so they sort by creation time and stay stable when a link is deleted.
    const links = await context.db.link.findMany({
      where: {
        workspaceId: context.workspace.id,
        domainId: context.domainLimit ?? domainId,
        status,
        id: cursor ? { lt: cursor } : undefined,
        tags: tagId ? { some: { tagId } } : undefined,
        OR: search
          ? [{ slug: contains }, { destination: contains }, { title: contains }]
          : undefined,
      },
      include: linkInclude,
      orderBy: { id: "desc" },
      take: limit + 1,
    })
    const page = links.slice(0, limit)

    return {
      links: page.map(serializeLink),
      nextCursor: links.length > limit ? (page.at(-1)?.id ?? null) : null,
    }
  })

const get = accessProcedure
  .route({ method: "GET", path: "/workspaces/{workspaceId}/links/{linkId}" })
  .input(linkInput)
  .use(requireAccess({ role: "member", scope: "links:read" }))
  .handler(async ({ context, input }) => {
    return serializeLink(await getLink(context.db, context, input.linkId))
  })

const create = accessProcedure
  .route({ method: "POST", path: "/workspaces/{workspaceId}/links", successStatus: 201 })
  .input(
    workspaceInput.extend({
      domainId: z.uuid(),
      slug: slugSchema.optional(),
      destination: destinationSchema,
      title: titleSchema.optional(),
      notes: notesSchema.optional(),
      tagIds: tagIdsSchema.optional(),
    }),
  )
  .use(requireAccess({ role: "member", scope: "links:write" }))
  .handler(async ({ context, input }) => {
    const { domainId, slug, destination, title, notes, tagIds = [] } = input

    const domain = await requireLinkDomain(context.db, context, domainId)

    if (domain.shared && slug && SHARED_DOMAIN_RESERVED_SLUGS.has(slug.toLowerCase())) {
      throw new ORPCError("BAD_REQUEST", { message: "That slug is reserved on this domain." })
    }

    function save(linkSlug: string) {
      return context.db.$transaction(async transaction => {
        await requireWorkspaceTags(transaction, context, tagIds)

        const link = await transaction.link.create({
          data: {
            workspaceId: context.workspace.id,
            domainId,
            slug: linkSlug,
            destination,
            title,
            notes,
            tags: { create: tagIds.map(tagId => ({ tagId })) },
          },
          include: linkInclude,
        })

        await queueUpsert(transaction, link)

        return link
      })
    }

    const attempts = slug ? 1 : GENERATED_SLUG_ATTEMPTS

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const link = await save(slug ?? generateSlug())

        // A recent visit may have cached this slug as missing.
        context.linkLookup.invalidateLink(link.domainId, link.slug)

        return serializeLink(link)
      } catch (error) {
        if (isForeignKeyConflict(error)) {
          throw createStaleReferenceError()
        }

        if (!isUniqueConflict(error)) {
          throw error
        }
      }
    }

    throw createSlugConflictError()
  })

const update = accessProcedure
  .route({ method: "PATCH", path: "/workspaces/{workspaceId}/links/{linkId}" })
  .input(
    linkInput.extend({
      slug: slugSchema.optional(),
      destination: destinationSchema.optional(),
      title: titleSchema.optional(),
      notes: notesSchema.optional(),
      status: z.enum(["active", "archived"]).optional(),
      tagIds: tagIdsSchema.optional(),
    }),
  )
  .use(requireAccess({ role: "member", scope: "links:write" }))
  .handler(async ({ context, input }) => {
    const { linkId, slug, destination, title, notes, status, tagIds } = input

    try {
      const { link, previousSlug } = await context.db.$transaction(async transaction => {
        const current = await getWritableLink(transaction, context, linkId)

        if (current.domain.shared && slug && slug.toLowerCase() !== current.slug.toLowerCase()) {
          throw createSharedSlugError()
        }

        if (tagIds) {
          await requireWorkspaceTags(transaction, context, tagIds)
        }

        const link = await transaction.link.update({
          where: { id: current.id },
          data: {
            slug,
            destination,
            title,
            notes,
            status,
            tags: tagIds && {
              deleteMany: {},
              create: tagIds.map(tagId => ({ tagId })),
            },
          },
          include: linkInclude,
        })

        if (current.slug.toLowerCase() !== link.slug.toLowerCase()) {
          await queueDelete(transaction, current.domain.hostname, current.slug)
        }

        await queueUpsert(transaction, link)

        return { link, previousSlug: current.slug }
      })

      context.linkLookup.invalidateLink(link.domainId, previousSlug)
      context.linkLookup.invalidateLink(link.domainId, link.slug)

      return serializeLink(link)
    } catch (error) {
      if (isForeignKeyConflict(error)) {
        throw createStaleReferenceError()
      }

      if (isUniqueConflict(error)) {
        throw createSlugConflictError()
      }

      throw error
    }
  })

const remove = accessProcedure
  .route({
    method: "DELETE",
    path: "/workspaces/{workspaceId}/links/{linkId}",
    successStatus: 204,
  })
  .input(linkInput)
  .use(requireAccess({ role: "member", scope: "links:write" }))
  .handler(async ({ context, input }) => {
    const link = await context.db.$transaction(async transaction => {
      const current = await getWritableLink(transaction, context, input.linkId)

      if (current.domain.shared) {
        throw createSharedSlugError()
      }

      await transaction.link.delete({ where: { id: current.id } })
      await queueDelete(transaction, current.domain.hostname, current.slug)

      return current
    })

    context.linkLookup.invalidateLink(link.domainId, link.slug)
  })

export const linksRouter = { list, get, create, update, delete: remove }
