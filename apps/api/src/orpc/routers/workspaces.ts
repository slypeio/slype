import { ORPCError } from "@orpc/server"
import {
  newWorkspaceSchema,
  WORKSPACE_ICON_MAX_BYTES,
  workspaceUpdateSchema,
} from "@slype/core/workspace"
import type { PrismaClient } from "@slype/database/client"
import { foldCase } from "@slype/redirect/edge"
import { findImageType } from "@underpin/favicon"
import { z } from "zod"
import type { Analytics } from "../../services/analytics/client"
import type { EventProperties } from "../../services/analytics/events"
import { removeFromSetup } from "../../services/domains/verification"
import { authedProcedure, isUniqueConflict, requireRole, workspaceInput } from "../procedures"

interface WorkspaceCreator {
  db: PrismaClient
  analytics: Analytics
  session: { id: string }
  user: { id: string }
}

/** Creates a workspace with the caller as its owner, and switches their session to it. */
export async function createOwnedWorkspace(
  { db, analytics, session, user }: WorkspaceCreator,
  input: z.infer<typeof newWorkspaceSchema>,
  source: EventProperties["workspace_created"]["source"],
) {
  try {
    // One nested write, so a workspace never exists without its owner.
    const workspace = await db.workspace.create({
      data: {
        ...input,
        memberships: { create: { userId: user.id, role: "owner" } },
        sessions: { connect: { id: session.id } },
      },
    })

    analytics.track({
      event: "workspace_created",
      userId: user.id,
      properties: { workspaceId: workspace.id, source },
    })

    return workspace
  } catch (error) {
    if (isUniqueConflict(error)) {
      throw new ORPCError("CONFLICT", { message: "That workspace slug is taken." })
    }

    throw error
  }
}

const list = authedProcedure.handler(async ({ context }) => {
  const memberships = await context.db.membership.findMany({
    where: { userId: context.user.id },
    include: { workspace: { include: { icon: { select: { hash: true } } } } },
    orderBy: { createdAt: "asc" },
  })

  // The stored choice can name a workspace the user has since left, so it falls back to the first.
  const activeId =
    memberships.find(({ workspaceId }) => workspaceId === context.session.activeWorkspaceId)
      ?.workspaceId ?? memberships[0]?.workspaceId

  return memberships.map(({ workspace, role }) => ({
    id: workspace.id,
    name: workspace.name,
    slug: workspace.slug,
    timezone: workspace.timezone,
    iconHash: workspace.icon?.hash ?? null,
    role,
    isActive: workspace.id === activeId,
  }))
})

const create = authedProcedure
  .input(newWorkspaceSchema)
  .handler(({ context, input }) => createOwnedWorkspace(context, input, "dashboard"))

const get = authedProcedure
  .input(workspaceInput)
  .use(requireRole("member"))
  .handler(({ context }) => ({ ...context.workspace, role: context.role }))

const switchWorkspace = authedProcedure
  .input(workspaceInput)
  .use(requireRole("member"))
  .handler(async ({ context }) => {
    await context.db.session.update({
      where: { id: context.session.id },
      data: { activeWorkspaceId: context.workspace.id },
    })

    return context.workspace
  })

const update = authedProcedure
  .input(workspaceInput.extend(workspaceUpdateSchema.shape))
  .use(requireRole("admin"))
  .handler(async ({ context, input }) => {
    try {
      return await context.db.workspace.update({
        where: { id: context.workspace.id },
        data: { name: input.name, slug: input.slug, timezone: input.timezone },
      })
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new ORPCError("CONFLICT", { message: "That workspace slug is taken." })
      }

      throw error
    }
  })

// The dashboard sends WebP, PNG or JPEG.
const ICON_TYPES = new Set(["image/png", "image/jpeg", "image/webp"])

const iconSchema = z
  .file()
  .max(WORKSPACE_ICON_MAX_BYTES, `Use an icon of at most ${WORKSPACE_ICON_MAX_BYTES / 1024} KB.`)

const setIcon = authedProcedure
  .input(workspaceInput.extend({ icon: iconSchema }))
  .use(requireRole("admin"))
  .handler(async ({ context, input }) => {
    const body = new Uint8Array(await input.icon.arrayBuffer())
    // The sent type can say anything, so the first bytes decide. An SVG can carry script.
    const contentType = findImageType(body)

    if (!contentType || !ICON_TYPES.has(contentType)) {
      throw new ORPCError("BAD_REQUEST", { message: "Use a PNG, JPEG or WebP image." })
    }

    const hash = new Bun.CryptoHasher("sha256").update(body).digest("hex").slice(0, 16)
    const data = { body, contentType, hash }

    await context.db.workspaceIcon.upsert({
      where: { workspaceId: context.workspace.id },
      create: { workspaceId: context.workspace.id, ...data },
      update: data,
    })

    return { iconHash: hash }
  })

const removeIcon = authedProcedure
  .input(workspaceInput)
  .use(requireRole("admin"))
  .handler(async ({ context }) => {
    await context.db.workspaceIcon.deleteMany({ where: { workspaceId: context.workspace.id } })
  })

const remove = authedProcedure
  .input(workspaceInput)
  .use(requireRole("owner"))
  .handler(async ({ context }) => {
    const { db, domains, workspace } = context

    // The delete cascades to these rows, so their hostnames must be read first.
    const hostnames = await db.domain.findMany({
      where: { workspaceId: workspace.id },
      select: { hostname: true },
    })

    // The workspace's links on a shared domain go too, and that domain stays, so each one needs its
    // own row to leave KV. `FOR UPDATE` waits for a link insert in flight and blocks new ones, so the
    // read below misses no link.
    const sharedLinks = await db.$transaction(async transaction => {
      await transaction.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${workspace.id} FOR UPDATE`

      const links = await transaction.link.findMany({
        where: { workspaceId: workspace.id, domain: { shared: true } },
        select: { domainId: true, slug: true, domain: { select: { hostname: true } } },
      })

      await transaction.outbox.createMany({
        data: links.map(({ slug, domain }) => ({
          action: "delete" as const,
          hostname: foldCase(domain.hostname),
          slug: foldCase(slug),
        })),
      })
      await transaction.workspace.delete({ where: { id: workspace.id } })

      return links
    })

    for (const { hostname } of hostnames) {
      domains.invalidateDomain(hostname)
    }

    for (const { domainId, slug } of sharedLinks) {
      context.linkLookup.invalidateLink(domainId, slug)
    }

    await Promise.all(hostnames.map(({ hostname }) => removeFromSetup(db, domains, hostname)))
  })

export const workspacesRouter = {
  list,
  create,
  get,
  switch: switchWorkspace,
  update,
  setIcon,
  removeIcon,
  delete: remove,
}
