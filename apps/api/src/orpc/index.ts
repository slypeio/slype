import { apiKeysRouter, discoverWorkspaces } from "./routers/api-keys"
import { domainsRouter } from "./routers/domains"
import { instanceRouter } from "./routers/instance"
import { linksRouter } from "./routers/links"
import { membersRouter } from "./routers/members"
import { connectionsRouter, consentsRouter } from "./routers/oauth"
import { statsRouter } from "./routers/stats"
import { tagsRouter } from "./routers/tags"
import { workspacesRouter } from "./routers/workspaces"

export const appRouter = {
  apiKeys: apiKeysRouter,
  connections: connectionsRouter,
  consents: consentsRouter,
  domains: domainsRouter,
  instance: instanceRouter,
  links: linksRouter,
  members: membersRouter,
  stats: statsRouter,
  tags: tagsRouter,
  workspaces: workspacesRouter,
}

export const restRouter = {
  workspaces: { list: discoverWorkspaces },
  domains: {
    list: domainsRouter.list,
    getSetup: domainsRouter.getSetup,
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
