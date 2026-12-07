import { Button } from "@underpin/ui/button"
import { cn } from "@underpin/ui/variants"
import type { ReactNode } from "react"

interface ButtonLinkProps {
  href: string
  children: ReactNode
  /** The page's main action, in the brand accent. Every other button is secondary. */
  primary?: boolean
  prefix?: ReactNode
  className?: string
}

/** A section's call to action: the dashboard's button at the site's larger, round size. */
export function ButtonLink({ href, children, primary, prefix, className }: ButtonLinkProps) {
  return (
    <Button
      variant={primary ? "primary" : "secondary"}
      bordered={!primary}
      size="lg"
      prefix={prefix}
      // The label is the children, which the button renders inside the link.
      // oxlint-disable-next-line jsx-a11y/control-has-associated-label
      render={<a href={href} />}
      className={cn(
        "h-11 rounded-full px-5 text-base",
        primary && "bg-brand text-brand-on hover:bg-brand/90",
        className,
      )}
    >
      {children}
    </Button>
  )
}
