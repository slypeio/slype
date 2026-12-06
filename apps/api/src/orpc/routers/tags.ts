import { ORPCError } from "@orpc/server"
import { TAG_COLORS, type TagColor, tagColorSchema, tagNameSchema } from "@slype/core/links"
import { z } from "zod"
import { accessProcedure, isUniqueConflict, requireAccess, workspaceInput } from "../procedures"

const tagInput = workspaceInput.extend({ tagId: z.uuid() })

function createConflictError() {
  return new ORPCError("CONFLICT", { message: "That tag already exists." })
}

/** The colours a new tag takes in turn when none is picked. Gray stays a deliberate choice. */
const ROTATING_COLORS = TAG_COLORS.filter(color => color !== "gray")

function getNextTagColor(tagCount: number): TagColor {
  return ROTATING_COLORS[tagCount % ROTATING_COLORS.length] ?? "blue"
}

function createNotFoundError() {
  return new ORPCError("NOT_FOUND", { message: "That tag does not exist." })
}

const list = accessProcedure
  .route({ method: "GET", path: "/workspaces/{workspaceId}/tags" })
  .input(workspaceInput)
  .use(requireAccess({ role: "member", scope: "tags:read" }))
  .handler(async ({ context }) => {
    // A key limited to one domain counts only that domain's links.
    const links = { where: { link: { domainId: context.domainLimit ?? undefined } } }

    const tags = await context.db.tag.findMany({
      where: { workspaceId: context.workspace.id },
      include: { _count: { select: { links } } },
      orderBy: { name: "asc" },
    })

    return tags.map(({ _count, ...tag }) => ({ ...tag, linkCount: _count.links }))
  })

const create = accessProcedure
  .route({ method: "POST", path: "/workspaces/{workspaceId}/tags", successStatus: 201 })
  .input(workspaceInput.extend({ name: tagNameSchema, color: tagColorSchema.optional() }))
  .use(requireAccess({ role: "member", scope: "tags:write" }))
  .handler(async ({ context, input }) => {
    const workspaceId = context.workspace.id
    const color =
      input.color ?? getNextTagColor(await context.db.tag.count({ where: { workspaceId } }))

    try {
      return await context.db.tag.create({ data: { workspaceId, name: input.name, color } })
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw createConflictError()
      }

      throw error
    }
  })

// A tag can sit on links in any domain, so changing or deleting one needs a key without a limit.
const update = accessProcedure
  .route({ method: "PATCH", path: "/workspaces/{workspaceId}/tags/{tagId}" })
  .input(tagInput.extend({ name: tagNameSchema.optional(), color: tagColorSchema.optional() }))
  .use(requireAccess({ role: "member", scope: "tags:write", workspaceWide: true }))
  .handler(async ({ context, input }) => {
    const where = { id: input.tagId, workspaceId: context.workspace.id }

    try {
      const { count } = await context.db.tag.updateMany({
        where,
        data: { name: input.name, color: input.color },
      })

      if (count === 0) {
        throw createNotFoundError()
      }
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw createConflictError()
      }

      throw error
    }

    return context.db.tag.findFirstOrThrow({ where })
  })

const remove = accessProcedure
  .route({
    method: "DELETE",
    path: "/workspaces/{workspaceId}/tags/{tagId}",
    successStatus: 204,
  })
  .input(tagInput)
  .use(requireAccess({ role: "member", scope: "tags:write", workspaceWide: true }))
  .handler(async ({ context, input }) => {
    const { count } = await context.db.tag.deleteMany({
      where: { id: input.tagId, workspaceId: context.workspace.id },
    })

    if (count === 0) {
      throw createNotFoundError()
    }
  })

export const tagsRouter = { list, create, update, delete: remove }
