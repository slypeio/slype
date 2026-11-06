type RequestHandler<Server> = (request: Request, server: Server) => Response | Promise<Response>

interface HostRouterOptions<Server> {
  dashboardHostname: string
  getHostname: (request: Request) => string | undefined
  handleApp: RequestHandler<Server>
  handleRedirect: RequestHandler<Server>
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
