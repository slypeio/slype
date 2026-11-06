import { Button } from "@dirstack/ui/button"
import { SideDrawer } from "@dirstack/ui/dialog"
import { Nav } from "@dirstack/ui/nav"
import { useState } from "react"
import { MenuIcon } from "~/web/components/icons"
import { SidebarNav } from "~/web/components/layout/sidebar-nav"
import { UserMenu } from "~/web/components/layout/user-menu"
import { WorkspaceMenu } from "~/web/components/layout/workspace-menu"

// The bar's height, which the drawer starts from. Its `h-[…]` class below spells the same value.
const HEADER_HEIGHT = "calc(3rem + env(safe-area-inset-top))"

/** Under `lg` the rail gives way to a sticky bar: the drawer toggle and the workspace switcher. */
export function MobileHeader() {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <header className="container sticky top-0 z-50 flex h-[calc(3rem+env(safe-area-inset-top))] items-center gap-2 border-b bg-canvas pt-[env(safe-area-inset-top)] lg:hidden">
      <SideDrawer
        open={isOpen}
        offset={HEADER_HEIGHT}
        trigger={
          <Button
            variant="ghost"
            aria-label={isOpen ? "Close the menu" : "Open the menu"}
            aria-expanded={isOpen}
            // `!` because the class merge keeps the Button's `h-control`, which comes later in the CSS.
            className="-ml-2.5 h-10! w-10 shrink-0 justify-center p-0"
          >
            <MenuIcon className="size-5" />
          </Button>
        }
        className="w-70"
        onOpenChange={setIsOpen}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
          <SidebarNav onNavigate={() => setIsOpen(false)} />
        </div>

        <Nav aria-label="Account" className="pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <UserMenu />
        </Nav>
      </SideDrawer>

      <div className="min-w-0 flex-1">
        <WorkspaceMenu />
      </div>
    </header>
  )
}
