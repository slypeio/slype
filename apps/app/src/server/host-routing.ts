import { getRequestHostname } from "@wend/redirect"
import { createFetch, type Fetchable } from "~/server/client-ip"

type RequestHandler<Server> = (request: Request, server: Server) => Response | Promise<Response>

interface HostRouterOptions<Server> {
  dashboardHostname: string
  getHostname: (request: Request) => string | undefined
  handleApp: RequestHandler<Server>
  handleRedirect: RequestHandler<Server>
}

interface ServerFetchOptions {
  dashboardHostname: string
  app: Fetchable
  handleRedirect: Fetchable["fetch"]
  trustedProxies: string[]
}

// A loopback host cannot be a custom domain, and health checks inside a container use one.
const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"])

/** Sends the dashboard host to the app, and every other host to the redirect handler. */
export function createHostRouter<Server>({
  dashboardHostname,
  getHostname,
  handleApp,
  handleRedirect,
}: HostRouterOptions<Server>) {
  return function routeByHost(request: Request, server: Server) {
    const hostname = getHostname(request)

    if (hostname === dashboardHostname || (hostname && LOOPBACK_HOSTNAMES.has(hostname))) {
      return handleApp(request, server)
    }

    return handleRedirect(request, server)
  }
}

/**
 * Builds the `fetch` for `Bun.serve`. Both routes go through `createFetch`, or a client could set
 * its own `x-forwarded-for` and forge its rate limit address and its country.
 */
export function createServerFetch({
  dashboardHostname,
  app,
  handleRedirect,
  trustedProxies,
}: ServerFetchOptions) {
  return createHostRouter({
    dashboardHostname,
    getHostname: getRequestHostname,
    handleApp: createFetch(app, trustedProxies),
    handleRedirect: createFetch({ fetch: handleRedirect }, trustedProxies),
  })
}
