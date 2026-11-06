import { ORPCError } from "@orpc/server"
import { z } from "zod"
import {
  authedProcedure,
  isUniqueConflict,
  requireRole,
  workspaceInput,
} from "~/server/rpc/procedures"

const nameSchema = z.string().trim().min(1).max(100)

// `Workspace.slug` compares with case, so only lowercase slugs are accepted.
const slugSchema = z
  .string()
  .min(2)
  .max(48)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase letters, numbers and single hyphens.")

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
  .input(z.object({ name: nameSchema, slug: slugSchema }))
  .handler(async ({ context, input }) => {
    try {
      // One nested write, so a workspace never exists without its owner.
      return await context.db.workspace.create({
        data: {
          ...input,
          memberships: { create: { userId: context.user.id, role: "owner" } },
          sessions: { connect: { id: context.session.id } },
        },
      })
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new ORPCError("CONFLICT", { message: "That workspace slug is taken." })
      }

      throw error
    }
  })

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
  .input(workspaceInput.extend({ name: nameSchema }))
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

    await db.workspace.delete({ where: { id: workspace.id } })

    for (const { hostname } of hostnames) {
      domains.invalidateDomain(hostname)
    }

    await Promise.all(hostnames.map(({ hostname }) => domains.setup.removeDomain(hostname)))
  })

export const workspacesRouter = {
  list,
  create,
  get,
  switch: switchWorkspace,
  update,
  delete: remove,
}
