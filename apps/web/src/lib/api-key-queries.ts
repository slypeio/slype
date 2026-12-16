import type { InferRouterOutputs } from "@orpc/server"
import type { QueryClient } from "@tanstack/react-query"
import type { AppRouter } from "api/orpc"
import { orpc } from "~/lib/api"

type ApiKeys = InferRouterOutputs<AppRouter>["apiKeys"]
export type PersonalKey = ApiKeys["personal"][number]
export type WorkspaceKey = ApiKeys["list"][number]

export const personalKeysQuery = orpc.apiKeys.personal.queryOptions()

export function getApiKeysQuery(workspaceId: string) {
  return orpc.apiKeys.list.queryOptions({ input: { workspaceId } })
}

export function invalidateApiKeys(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: orpc.apiKeys.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.members.list.key() }),
  ])
}
