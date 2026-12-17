import { ORPCError } from "@orpc/server"
import { TAG_COLORS, type TagColor, tagColorSchema, tagNameSchema } from "@slype/core/links"
import { z } from "zod"
import { createOnce } from "../create-once"
import { accessProcedure, requireAccess, withConflictMessage, workspaceInput } from "../procedures"
import { tagResponse } from "../responses"

const tagInput = workspaceInput.extend({ tagId: z.uuid().describe("Tag ID from listTags.") })

const CONFLICT_MESSAGE = "That tag already exists."

function createNotFoundError() {
  return new ORPCError("NOT_FOUND", { message: "That tag does not exist." })
}

/** The colours a new tag takes in turn when none is picked. Gray stays a deliberate choice. */
const ROTATING_COLORS = TAG_COLORS.filter(color => color !== "gray")

function getNextTagColor(tagCount: number): TagColor {
  return ROTATING_COLORS[tagCount % ROTATING_COLORS.length] ?? "blue"
}

const list = accessProcedure
  .route({
    operationId: "listTags",
    summary: "List tags in a workspace.",
    description: "Requires tags:read.",
    method: "GET",
    path: "/workspaces/{workspaceId}/tags",
  })
  .input(workspaceInput)
  .use(requireAccess({ role: "member", scope: "tags:read" }))
  .output(z.array(tagResponse.extend({ linkCount: z.number() })))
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
  .route({
    operationId: "createTag",
    summary: "Create a tag.",
    description: "Requires tags:write.",
    method: "POST",
    path: "/workspaces/{workspaceId}/tags",
    successStatus: 201,
  })
  .input(
    workspaceInput.extend({
      name: tagNameSchema.describe("Tag name, unique within this workspace."),
      color: tagColorSchema.optional().describe("Tag color."),
    }),
  )
  .use(requireAccess({ role: "member", scope: "tags:write" }))
  .output(tagResponse)
  .handler(async ({ context, input }) => {
    const workspaceId = context.workspace.id
    return withConflictMessage(CONFLICT_MESSAGE, () =>
      createOnce(context, "tags", input, tagResponse, async transaction => {
        const color =
          input.color ?? getNextTagColor(await transaction.tag.count({ where: { workspaceId } }))
        return transaction.tag.create({ data: { workspaceId, name: input.name, color } })
      }),
    )
  })

// A tag can sit on links in any domain, so changing or deleting one needs a key without a limit.
const update = accessProcedure
  .route({
    operationId: "updateTag",
    summary: "Update a tag.",
    description: "Requires tags:write.",
    method: "PATCH",
    path: "/workspaces/{workspaceId}/tags/{tagId}",
  })
  .input(
    tagInput.extend({
      name: tagNameSchema.optional().describe("Tag name, unique within this workspace."),
      color: tagColorSchema.optional().describe("Tag color."),
    }),
  )
  .use(requireAccess({ role: "member", scope: "tags:write", workspaceWide: true }))
  .output(tagResponse)
  .handler(async ({ context, input }) => {
    const where = { id: input.tagId, workspaceId: context.workspace.id }

    const { count } = await withConflictMessage(CONFLICT_MESSAGE, () =>
      context.db.tag.updateMany({ where, data: { name: input.name, color: input.color } }),
    )

    if (count === 0) {
      throw createNotFoundError()
    }

    return context.db.tag.findFirstOrThrow({ where })
  })

const remove = accessProcedure
  .route({
    operationId: "deleteTag",
    summary: "Delete a tag.",
    description: "Requires tags:write.",
    method: "DELETE",
    path: "/workspaces/{workspaceId}/tags/{tagId}",
    successStatus: 204,
  })
  .input(tagInput)
  .use(requireAccess({ deletion: true, role: "member", scope: "tags:write", workspaceWide: true }))
  .output(z.void())
  .handler(async ({ context, input }) => {
    const { count } = await context.db.tag.deleteMany({
      where: { id: input.tagId, workspaceId: context.workspace.id },
    })

    if (count === 0) {
      throw createNotFoundError()
    }
  })

export const tagsRouter = { list, create, update, delete: remove }
