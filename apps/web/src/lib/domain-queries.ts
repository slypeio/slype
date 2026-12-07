import { arrayMove } from "@dnd-kit/sortable"
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query"
import { getErrorMessage } from "@underpin/utils"
import { useState } from "react"
import { toast } from "sonner"
import { orpc } from "~/lib/api"
import type { DomainItem } from "~/lib/links"

export function getDomainsQuery(workspaceId: string) {
  return orpc.domains.list.queryOptions({ input: { workspaceId } })
}

export function getDomainQuery(workspaceId: string, domainId: string) {
  return orpc.domains.get.queryOptions({ input: { workspaceId, domainId } })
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

interface MovedDomains {
  domains: DomainItem[]
  /** The fetched list the move started from. Once the fetch changes, the cache wins. */
  base: DomainItem[] | undefined
}

interface ReorderVariables {
  domainIds: string[]
  /** The list as it stood before the move, which a failed save puts back. */
  previous: DomainItem[]
}

/**
 * The workspace's domains in display order, and the move a drag makes. A failed save puts the old
 * order back. The moved list also lives in state, because TanStack Query reports a cache write a
 * task late, and for that frame the dropped row would jump back to its old slot.
 */
export function useDomainOrder(workspaceId: string, domains: DomainItem[] | undefined) {
  const queryClient = useQueryClient()
  const listKey = getDomainsQuery(workspaceId).queryKey
  const [moved, setMoved] = useState<MovedDomains>()
  const placed = moved && moved.base === domains ? moved.domains : domains

  const reorder = useMutation({
    mutationFn: ({ domainIds }: ReorderVariables) =>
      orpc.domains.reorder.call({ workspaceId, domainIds }),
    onError: (error, { previous }) => {
      queryClient.setQueryData(listKey, previous)
      // The old list may be the move's own base, which would keep the moved order on screen.
      setMoved(undefined)
      toast.error(getErrorMessage(error))
    },
    onSettled: () => invalidateDomainLists(queryClient, workspaceId),
  })

  function move(from: number, to: number) {
    if (!placed) {
      return
    }

    const next = arrayMove(placed, from, to)

    // A refetch already in flight would land the old order over the new one.
    void queryClient.cancelQueries({ queryKey: listKey }, { revert: false })
    queryClient.setQueryData(listKey, next)
    setMoved({ domains: next, base: domains })
    reorder.mutate({ domainIds: next.map(domain => domain.id), previous: placed })
  }

  return { domains: placed, move }
}
