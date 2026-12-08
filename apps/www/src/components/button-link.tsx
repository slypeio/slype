import type { ComponentProps, ReactNode } from "react"
import { Button } from "~/components/button"

interface ButtonLinkProps {
  href: string
  children: ReactNode
  /** The page's main action, in the brand accent. Every other button is secondary. */
  primary?: boolean
  size?: ComponentProps<typeof Button>["size"]
  prefix?: ReactNode
  className?: string
}

/** A `Button` drawn as a link. */
export function ButtonLink({ href, children, primary, size, prefix, className }: ButtonLinkProps) {
  return (
    <Button
      variant={primary ? "primary" : "secondary"}
      size={size}
      prefix={prefix}
      // The label is the children, which the button renders inside the link.
      // oxlint-disable-next-line jsx-a11y/control-has-associated-label
      render={<a href={href} />}
      className={className}
    >
      {children}
    </Button>
  )
}
