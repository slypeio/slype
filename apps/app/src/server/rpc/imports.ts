import { ORPCError } from "@orpc/server"
import { newWorkspaceSchema } from "@wend/core/workspace"
import { z } from "zod"
import { createDubClient, DubApiError, dubApiKeySchema } from "~/server/importers/dub/client"
import { applyDubImport, previewDubImport } from "~/server/importers/dub/run"
import {
  authedProcedure,
  type Context,
  isUniqueConflict,
  requireRole,
  workspaceInput,
} from "~/server/rpc/procedures"
import { createOwnedWorkspace } from "~/server/rpc/workspaces"

const REFUSED_STATUSES = new Set([401, 403])

/** Reads a Dub workspace. The key stays in this request: it is never stored or logged. */
async function getDubSnapshot({ dubFetch }: Context, apiKey: string) {
  try {
    return await createDubClient({ apiKey, fetch: dubFetch }).getSnapshot()
  } catch (error) {
    if (!(error instanceof DubApiError)) {
      throw error
    }

    if (error.status && REFUSED_STATUSES.has(error.status)) {
      throw new ORPCError("BAD_REQUEST", { message: "Dub refused that API key." })
    }

    throw new ORPCError("BAD_GATEWAY", { message: error.message })
  }
}

// Dub keys belong to one workspace, so the workspace to create comes from the key. A rerun finds it
// among the caller's memberships.
const createWorkspace = authedProcedure
  .input(z.object({ apiKey: dubApiKeySchema }))
  .handler(async ({ context, input }) => {
    context.keepRequestOpen()

    const { workspace } = await getDubSnapshot(context, input.apiKey)
    const parsed = newWorkspaceSchema.safeParse(workspace)

    if (!parsed.success) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Dub returned no usable workspace name and slug. Create the workspace yourself.",
      })
    }

    const membership = await context.db.membership.findFirst({
      where: { userId: context.user.id, workspace: { slug: parsed.data.slug } },
      include: { workspace: true },
    })

    return membership?.workspace ?? createOwnedWorkspace(context, parsed.data)
  })

// A dry run is the default, so a saving import has to be asked for.
const dub = authedProcedure
  .input(workspaceInput.extend({ apiKey: dubApiKeySchema, dryRun: z.boolean().default(true) }))
  .use(requireRole("admin"))
  .handler(async ({ context, input }) => {
    context.keepRequestOpen()

    const { db, domains, linkLookup, workspace } = context
    const snapshot = await getDubSnapshot(context, input.apiKey)
    const options = {
      db,
      snapshot,
      workspaceId: workspace.id,
      dashboardHostname: domains.dashboardHostname,
    }

    if (input.dryRun) {
      return previewDubImport(options)
    }

    try {
      return await applyDubImport({ ...options, linkLookup, domains })
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new ORPCError("CONFLICT", {
          message: "A domain or link changed during the import, and nothing was saved. Try again.",
        })
      }

      throw error
    }
  })

export const importsRouter = { createWorkspace, dub }
