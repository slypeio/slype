import { apiKeysRouter } from "~/server/rpc/api-keys"
import { domainsRouter } from "~/server/rpc/domains"
import { importsRouter } from "~/server/rpc/imports"
import { linksRouter } from "~/server/rpc/links"
import { membersRouter } from "~/server/rpc/members"
import { statsRouter } from "~/server/rpc/stats"
import { tagsRouter } from "~/server/rpc/tags"
import { workspacesRouter } from "~/server/rpc/workspaces"

export const appRouter = {
  apiKeys: apiKeysRouter,
  domains: domainsRouter,
  imports: importsRouter,
  links: linksRouter,
  members: membersRouter,
  stats: statsRouter,
  tags: tagsRouter,
  workspaces: workspacesRouter,
}

/** The public REST API. A procedure joins it by declaring a `.route()`. */
export const restRouter = {
  links: linksRouter,
  tags: tagsRouter,
}

export type AppRouter = typeof appRouter
