import type { InferRouterOutputs } from "@orpc/server"
import type { QueryClient } from "@tanstack/react-query"
import type { AppRouter } from "api/orpc"
import { orpc } from "~/lib/api"

export type PersonalKey = InferRouterOutputs<AppRouter>["apiKeys"]["personal"][number]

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
