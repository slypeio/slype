import { apiKeysRouter } from "./routers/api-keys"
import { configRouter } from "./routers/config"
import { domainsRouter } from "./routers/domains"
import { importsRouter } from "./routers/imports"
import { instanceRouter } from "./routers/instance"
import { linksRouter } from "./routers/links"
import { membersRouter } from "./routers/members"
import { statsRouter } from "./routers/stats"
import { tagsRouter } from "./routers/tags"
import { workspacesRouter } from "./routers/workspaces"

export const appRouter = {
  apiKeys: apiKeysRouter,
  config: configRouter,
  domains: domainsRouter,
  imports: importsRouter,
  instance: instanceRouter,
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
