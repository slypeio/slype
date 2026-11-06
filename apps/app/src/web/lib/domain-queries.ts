import { orpc } from "~/web/lib/api"

export function getDomainsQuery(workspaceId: string) {
  return orpc.domains.list.queryOptions({ input: { workspaceId } })
}
