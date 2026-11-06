import { workspacesRouter } from "~/server/rpc/workspaces"

export const appRouter = {
  workspaces: workspacesRouter,
}

export type AppRouter = typeof appRouter
