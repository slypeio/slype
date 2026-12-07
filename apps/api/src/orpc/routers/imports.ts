import { ORPCError } from "@orpc/server"
import { timeZoneSchema } from "@slype/core/time-zone"
import { newWorkspaceSchema } from "@slype/core/workspace"
import { z } from "zod"
import type { Analytics } from "../../services/analytics/client"
import { createDubClient, DubApiError, dubApiKeySchema } from "../../services/importers/dub/client"
import type { ImportReport } from "../../services/importers/dub/plan"
import { applyDubImport, previewDubImport } from "../../services/importers/dub/run"
import {
  authedProcedure,
  type Context,
  isUniqueConflict,
  requireRole,
  workspaceInput,
} from "../procedures"
import { createOwnedWorkspace } from "./workspaces"

const REFUSED_STATUSES = new Set([401, 403])

/** One `import_completed`, and one `link_created` for all the links the import saved. */
function trackImport(
  analytics: Analytics,
  userId: string,
  workspaceId: string,
  report: ImportReport,
) {
  const links = report.links.create
  const domains = report.domains.filter(domain => domain.action === "create").length

  analytics.track({
    event: "import_completed",
    userId,
    properties: { workspaceId, links, domains },
  })

  if (links > 0) {
    analytics.track({
      event: "link_created",
      userId,
      properties: { workspaceId, source: "import", count: links },
    })
  }
}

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
  .input(z.object({ apiKey: dubApiKeySchema, timezone: timeZoneSchema.optional() }))
  .handler(async ({ context, input }) => {
    context.keepRequestOpen()

    const { workspace } = await getDubSnapshot(context, input.apiKey)
    // Dub's answer names no zone, so the new workspace takes the one the dashboard sends.
    const parsed = newWorkspaceSchema.safeParse({ ...workspace, timezone: input.timezone })

    if (!parsed.success) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Dub returned no usable workspace name and slug. Create the workspace yourself.",
      })
    }

    const membership = await context.db.membership.findFirst({
      where: { userId: context.user.id, workspace: { slug: parsed.data.slug } },
      include: { workspace: true },
    })

    return membership?.workspace ?? createOwnedWorkspace(context, parsed.data, "import")
  })

// A dry run is the default, so a saving import has to be asked for.
const dub = authedProcedure
  .input(workspaceInput.extend({ apiKey: dubApiKeySchema, dryRun: z.boolean().default(true) }))
  .use(requireRole("admin"))
  .handler(async ({ context, input }) => {
    context.keepRequestOpen()

    const { db, domains, linkLookup, workspace, analytics, user } = context
    const snapshot = await getDubSnapshot(context, input.apiKey)
    const options = {
      db,
      snapshot,
      workspaceId: workspace.id,
      dashboardHostname: domains.dashboardHostname,
    }

    if (input.dryRun) {
      const preview = await previewDubImport(options)
      analytics.track({
        event: "import_previewed",
        userId: user.id,
        properties: { workspaceId: workspace.id },
      })
      return preview
    }

    analytics.track({
      event: "import_started",
      userId: user.id,
      properties: { workspaceId: workspace.id },
    })

    try {
      const report = await applyDubImport({ ...options, linkLookup, domains })
      trackImport(analytics, user.id, workspace.id, report)
      return report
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
