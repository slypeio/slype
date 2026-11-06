import { buttonVariants } from "@dirstack/ui/button"
import { Nav } from "@dirstack/ui/nav"
import type { ReactNode } from "react"
import { MobileHeader } from "~/web/components/layout/mobile-header"
import { SidebarNav } from "~/web/components/layout/sidebar-nav"
import { UserMenu } from "~/web/components/layout/user-menu"
import { WorkspaceMenu } from "~/web/components/layout/workspace-menu"

interface RootLayoutProps {
  children: ReactNode
}

/** The signed-in frame: the rail on a wide screen, the bar and its drawer on a narrow one. */
export function RootLayout({ children }: RootLayoutProps) {
  return (
    <div className="flex min-h-dvh max-lg:flex-col">
      {/* `absolute` restates what `sr-only` sets, because the button's own `relative` would win. */}
      <a
        href="#main"
        className={buttonVariants({
          variant: "secondary",
          className:
            "sr-only absolute focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50",
        })}
      >
        Skip to content
      </a>

      <MobileHeader />

      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r bg-canvas lg:flex">
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <Nav aria-label="Current workspace" className="pt-3 pb-1">
            <WorkspaceMenu />
          </Nav>

          <SidebarNav />
        </div>

        <Nav aria-label="Account" className="pb-3">
          <UserMenu />
        </Nav>
      </aside>

      <main id="main" className="container min-w-0 flex-1 py-5">
        {children}
      </main>
    </div>
  )
}
