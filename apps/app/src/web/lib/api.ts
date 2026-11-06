import { createORPCClient } from "@orpc/client"
import { RPCLink } from "@orpc/client/fetch"
import { SimpleCsrfProtectionLinkPlugin } from "@orpc/client/plugins"
import type { RouterClient } from "@orpc/server"
import { createTanstackQueryUtils } from "@orpc/tanstack-query"
import type { AppRouter } from "~/server/rpc/router"

// The dashboard and the API share an origin: Vite proxies `/api` in development.
const link = new RPCLink({
  url: `${location.origin}/api/rpc`,
  plugins: [new SimpleCsrfProtectionLinkPlugin()],
})

const client: RouterClient<AppRouter> = createORPCClient(link)

export const orpc = createTanstackQueryUtils(client)
