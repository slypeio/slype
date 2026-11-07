import { orpc } from "~/lib/api"

export function getApiKeysQuery(workspaceId: string) {
  return orpc.apiKeys.list.queryOptions({ input: { workspaceId } })
}
