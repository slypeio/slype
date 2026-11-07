import { Toaster } from "@dirstack/ui/toaster"
import { TooltipProvider } from "@dirstack/ui/tooltip"
import type { QueryClient } from "@tanstack/react-query"
import { createRootRouteWithContext, Outlet } from "@tanstack/react-router"

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: RootRoute,
})

function RootRoute() {
  return (
    <TooltipProvider delay={250} closeDelay={0} timeout={1000}>
      <Outlet />
      <Toaster />
    </TooltipProvider>
  )
}
