import { apiKeysRouter, discoverWorkspaces } from "./routers/api-keys"
import { domainsRouter, domainSetup } from "./routers/domains"
import { importsRouter } from "./routers/imports"
import { instanceRouter } from "./routers/instance"
import { linksRouter } from "./routers/links"
import { membersRouter } from "./routers/members"
import { statsRouter } from "./routers/stats"
import { tagsRouter } from "./routers/tags"
import { workspacesRouter } from "./routers/workspaces"

export const appRouter = {
  apiKeys: apiKeysRouter,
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
  workspaces: { list: discoverWorkspaces },
  domains: {
    list: domainsRouter.listForLinks,
    get: domainSetup,
    create: domainsRouter.create,
    verify: domainsRouter.verify,
    update: domainsRouter.update,
    delete: domainsRouter.delete,
  },
  stats: statsRouter,
  links: linksRouter,
  tags: tagsRouter,
}

export type AppRouter = typeof appRouter
