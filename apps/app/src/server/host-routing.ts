import { findRequestHostname } from "@wend/redirect"
import { createFetch, type Fetchable } from "~/server/client-ip"
import { TLS_CHECK_PATH } from "~/server/domains/tls-check"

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

function isTlsCheck(request: Request) {
  return URL.parse(request.url)?.pathname === TLS_CHECK_PATH
}

/**
 * Sends the dashboard host to the app, and every other host to the redirect handler. The TLS check
 * reaches the app on any host, because Caddy in another container calls it by a service name.
 */
export function createHostRouter<Server>({
  dashboardHostname,
  getHostname,
  handleApp,
  handleRedirect,
}: HostRouterOptions<Server>) {
  return function routeByHost(request: Request, server: Server) {
    const hostname = getHostname(request)

    const isAppHost =
      hostname === dashboardHostname || (hostname && LOOPBACK_HOSTNAMES.has(hostname))

    if (isAppHost || isTlsCheck(request)) {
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
    getHostname: findRequestHostname,
    handleApp: createFetch(app, trustedProxies),
    handleRedirect: createFetch({ fetch: handleRedirect }, trustedProxies),
  })
}
