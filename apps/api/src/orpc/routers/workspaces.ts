import { ORPCError } from "@orpc/server"
import { newWorkspaceSchema, workspaceNameSchema } from "@slype/core/workspace"
import type { PrismaClient } from "@slype/database/client"
import { foldCase } from "@slype/redirect/edge"
import type { z } from "zod"
import { removeFromSetup } from "../../services/domains/verification"
import { authedProcedure, isUniqueConflict, requireRole, workspaceInput } from "../procedures"

interface WorkspaceCreator {
  db: PrismaClient
  session: { id: string }
  user: { id: string }
}

/** Creates a workspace with the caller as its owner, and switches their session to it. */
export async function createOwnedWorkspace(
  { db, session, user }: WorkspaceCreator,
  input: z.infer<typeof newWorkspaceSchema>,
) {
  try {
    // One nested write, so a workspace never exists without its owner.
    return await db.workspace.create({
      data: {
        ...input,
        memberships: { create: { userId: user.id, role: "owner" } },
        sessions: { connect: { id: session.id } },
      },
    })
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
    include: { workspace: true },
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
    role,
    isActive: workspace.id === activeId,
  }))
})

const create = authedProcedure
  .input(newWorkspaceSchema)
  .handler(({ context, input }) => createOwnedWorkspace(context, input))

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
  .input(workspaceInput.extend({ name: workspaceNameSchema }))
  .use(requireRole("admin"))
  .handler(({ context, input }) => {
    return context.db.workspace.update({
      where: { id: context.workspace.id },
      data: { name: input.name },
    })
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
  delete: remove,
}
