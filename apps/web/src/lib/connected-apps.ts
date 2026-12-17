import type { InferRouterOutputs } from "@orpc/server"
import type { QueryClient } from "@tanstack/react-query"
import type { AppRouter } from "api/orpc"
import { orpc } from "~/lib/api"

type OAuth = InferRouterOutputs<AppRouter>["oauth"]
export type PersonalApp = OAuth["personal"][number]

export const personalAppsQuery = orpc.oauth.personal.queryOptions()

export function getWorkspaceAppsQuery(workspaceId: string) {
  return orpc.oauth.list.queryOptions({ input: { workspaceId } })
}

export function invalidateConnectedApps(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: orpc.oauth.key() })
}
