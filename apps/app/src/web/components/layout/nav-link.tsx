import { Button } from "@dirstack/ui/button"
import { navItem } from "@dirstack/ui/nav"
import { createLink } from "@tanstack/react-router"
import type { ComponentProps, ReactNode } from "react"

interface NavLinkRowProps extends ComponentProps<"a"> {
  icon: ReactNode
}

/** A rail row. The router sets `aria-current="page"` on a match, which the row's style reads. */
function NavLinkRow({ icon, className, children, ...anchor }: NavLinkRowProps) {
  return (
    <Button
      variant="ghost"
      size="sm"
      prefix={icon}
      className={navItem({ className })}
      render={<a {...anchor} />}
    >
      {children}
    </Button>
  )
}

export const NavLink = createLink(NavLinkRow)
