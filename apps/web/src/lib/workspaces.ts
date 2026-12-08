import {
  type QueryClient,
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { orpc } from "~/lib/api"

export const workspacesQuery = orpc.workspaces.list.queryOptions()

/**
 * The workspace on screen, for a route loader, which runs outside React. The `_authed` guard has
 * loaded the list by then, so this reads the cache. Undefined when the caller has no workspace.
 */
export function findActiveWorkspace(queryClient: QueryClient) {
  return queryClient.getQueryData(workspacesQuery.queryKey)?.find(({ isActive }) => isActive)
}

/** Every workspace the user belongs to, oldest membership first. */
export function useWorkspaces() {
  return useSuspenseQuery(workspacesQuery).data
}

/** The workspace on screen. Every screen passes its `id` to the procedures it calls. */
export function useCurrentWorkspace() {
  const workspaces = useWorkspaces()

  return workspaces.find(workspace => workspace.isActive)
}

/** The workspace on screen, for a page under the dashboard layout, which redirects without one. */
export function useActiveWorkspace() {
  const workspace = useCurrentWorkspace()

  if (!workspace) {
    throw new Error("This page needs a workspace.")
  }

  return workspace
}

/**
 * Opens home after the user joins, leaves or deletes a workspace. Every cached answer is refetched
 * first, the workspace list included: the route guards read it with no observer, so a plain
 * invalidation would skip it and they would read the old list.
 */
export function useReturnHome() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  return async () => {
    await queryClient.invalidateQueries({ refetchType: "all" })
    await navigate({ to: "/" })
  }
}

/**
 * Switches the session to another workspace, then opens home, because the page on screen may
 * belong to the old one. Every other cached answer is refetched for the same reason.
 */
export function useSwitchWorkspace() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  return useMutation(
    orpc.workspaces.switch.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries()
        await navigate({ to: "/" })
      },
    }),
  )
}
