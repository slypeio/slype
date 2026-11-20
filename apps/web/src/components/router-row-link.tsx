import { Link, useRouter } from "@tanstack/react-router"
import type { ComponentProps } from "react"

/**
 * A table's row link through the router, for a `DataTable`'s `renderRowLink`: the row opens its
 * `href` in place and preloads it on intent, as every other link in the dashboard does. The href's
 * query string goes in as `search`, since `to` takes a path alone.
 */
export function RouterRowLink({ href = "", ...props }: ComponentProps<"a">) {
  const router = useRouter()
  const [pathname = "", query = ""] = href.split("?")

  return <Link {...props} to={pathname} search={router.options.parseSearch(`?${query}`)} />
}
