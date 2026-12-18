import type { InferRouterOutputs } from "@orpc/server"
import type { QueryClient } from "@tanstack/react-query"
import type { AppRouter } from "api/orpc"
import { orpc } from "~/lib/api"

type Connections = InferRouterOutputs<AppRouter>["connections"]
export type PersonalApp = Connections["listOwn"][number]

export const personalAppsQuery = orpc.connections.listOwn.queryOptions()

export function getWorkspaceAppsQuery(workspaceId: string) {
  return orpc.connections.list.queryOptions({ input: { workspaceId } })
}

export function invalidateConnectedApps(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: orpc.connections.key() })
}
