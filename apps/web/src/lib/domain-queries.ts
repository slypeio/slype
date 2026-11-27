import type { QueryClient } from "@tanstack/react-query"
import { orpc } from "~/lib/api"

export function getDomainsQuery(workspaceId: string) {
  return orpc.domains.list.queryOptions({ input: { workspaceId } })
}

/** The domains a link can go on: the workspace's own, then the shared ones. */
export function getLinkDomainsQuery(workspaceId: string) {
  return orpc.domains.listForLinks.queryOptions({ input: { workspaceId } })
}

/** Refreshes both domain lists after the workspace's domains change. */
export function invalidateDomainLists(queryClient: QueryClient, workspaceId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: getDomainsQuery(workspaceId).queryKey }),
    queryClient.invalidateQueries({ queryKey: getLinkDomainsQuery(workspaceId).queryKey }),
  ])
}
