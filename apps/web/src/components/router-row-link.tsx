import { Link } from "@tanstack/react-router"
import type { ComponentProps } from "react"

/**
 * A table's row link through the router, for a `DataTable`'s `renderRowLink`: the row opens its
 * `href` in place and preloads it on intent, as every other link in the dashboard does.
 */
export function RouterRowLink({ href, ...props }: ComponentProps<"a">) {
  return <Link {...props} to={href} />
}
