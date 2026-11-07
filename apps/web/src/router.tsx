import { createRouter } from "@tanstack/react-router"
import { NotFound } from "~/components/layout/not-found"
import { RouterError } from "~/components/layout/router-error"
import { queryClient } from "~/lib/query-client"
import { routeTree } from "~/routeTree.gen"

export const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: "intent",
  // The query cache decides what is fresh, so the router keeps no copy of its own.
  defaultPreloadStaleTime: 0,
  defaultErrorComponent: RouterError,
  defaultNotFoundComponent: NotFound,
})

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}
