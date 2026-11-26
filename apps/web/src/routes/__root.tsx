import type { QueryClient } from "@tanstack/react-query"
import { createRootRouteWithContext, Outlet } from "@tanstack/react-router"
import { Toaster } from "@underpin/ui/toaster"
import { TooltipProvider } from "@underpin/ui/tooltip"
import { useAnalytics } from "~/lib/analytics"

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: RootRoute,
})

function RootRoute() {
  useAnalytics()

  return (
    <TooltipProvider delay={250} closeDelay={0} timeout={1000}>
      <Outlet />
      <Toaster />
    </TooltipProvider>
  )
}
