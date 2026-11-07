import { orpc } from "~/lib/api"

export function getDomainsQuery(workspaceId: string) {
  return orpc.domains.list.queryOptions({ input: { workspaceId } })
}
