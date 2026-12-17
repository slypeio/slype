import { OpenAPIHandler } from "@orpc/openapi/fetch"
import { onError, ORPCError } from "@orpc/server"
import { RPCHandler } from "@orpc/server/fetch"
import { SimpleCsrfProtectionHandlerPlugin } from "@orpc/server/plugins"
import { IDEMPOTENCY_KEY, markReplayed } from "@underpin/idempotency/http"
import { mcpCors } from "@underpin/mcp/oauth"
import { Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { cors } from "hono/cors"
import { createEdgeRoutes } from "./edge"
import { findSession } from "./lib/auth"
import { corsPaths, createAuthHandler, discoveryPaths } from "./lib/oauth"
import { appRouter, restRouter } from "./orpc/index"
import { getOpenApiDocument } from "./orpc/openapi"
import type { Context } from "./orpc/procedures"
import type { DashboardFiles } from "./services/dashboard"
import { handleTlsCheck, TLS_CHECK_PATH } from "./services/domains/tls-check"
import { type FaviconService, ICON_TTL_MS, MISS_TTL_MS } from "./services/favicons"
import { createMcpHandler } from "./services/mcp"

interface RequestServer {
  mcp?: boolean // Set only by in-process calls from the MCP server.
  timeout?(request: Request, seconds: number): void
}

interface AppServices extends Omit<
  Context,
  "headers" | "keepRequestOpen" | "retry" | "bearerOnly"
> {
  favicons: FaviconService
  // The built dashboard. Without it, as in development where Vite serves the dashboard, every
  // dashboard page answers 404.
  dashboard?: DashboardFiles
  edgeSecret?: string // Serves `/api/edge/*` for the cloud Worker. Unset, those routes answer 404.
  revision?: string // The commit the image was built from, reported by `/api/health`.
}

// A fetched or uploaded image is untrusted, so nothing in it may run if someone opens its URL.
const IMAGE_HEADERS = {
  "content-security-policy": "default-src 'none'; sandbox",
  "x-content-type-options": "nosniff",
}

// A URL with the current hash never changes its answer, so it may be cached for a year.
const CURRENT_ICON_TTL_S = 365 * 24 * 60 * 60

// No dashboard or REST call comes near 1 MB: the largest is a 64 KB workspace icon, and the Dub
// import sends only a key. The limit applies before oRPC reads the body, so before any procedure
// checks the caller's role.
export const MAX_BODY_BYTES = 1024 * 1024

// The Worker's click batches are the largest bodies the app takes. 4 MB fits the 1,000 clicks
// `/api/edge/clicks` accepts, each with a referrer at its full length.
export const MAX_EDGE_BODY_BYTES = 4 * 1024 * 1024

/**
 * Refuses a body over `maxSize` with 413. A declared length over it is refused unread, and a
 * streamed body stops being read once it passes the limit.
 */
function limitBody(maxSize: number) {
  return bodyLimit({
    maxSize,
    onError: context => {
      const error = new ORPCError("PAYLOAD_TOO_LARGE", {
        message: `The request body is over ${maxSize} bytes.`,
      })

      return context.json(error.toJSON(), 413)
    },
  })
}

// A refusal is an answer, so only unexpected failures reach the log.
function logUnexpectedError(error: unknown) {
  if (!(error instanceof ORPCError) || error.status >= 500) {
    console.error(error)
  }
}

export function createApp({
  db,
  waitUntil,
  auth,
  linkLookup,
  domains,
  dubFetch,
  signUpMode,
  analytics,
  favicons,
  dashboard,
  edgeSecret,
  revision,
}: AppServices) {
  const app = new Hono<{ Bindings: RequestServer }>()

  const rpcHandler = new RPCHandler(appRouter, {
    plugins: [new SimpleCsrfProtectionHandlerPlugin()],
    interceptors: [onError(logUnexpectedError)],
  })
  const restHandler = new OpenAPIHandler(restRouter, {
    interceptors: [onError(logUnexpectedError)],
  })

  function getHandlerContext(
    request: Request,
    server: RequestServer | undefined,
    headers: Headers,
  ) {
    return {
      db,
      waitUntil,
      auth,
      linkLookup,
      domains,
      dubFetch,
      signUpMode,
      analytics,
      keepRequestOpen: () => server?.timeout?.(request, 0),
      headers,
    } satisfies Context
  }

  // Liveness only: the process is up and serving. It checks no dependency.
  app.get("/api/health", context => {
    return context.json({ status: "ok", revision })
  })

  for (const path of ["/api/auth/*", "/api/rpc/*", "/api/v1/*"]) {
    app.use(path, limitBody(MAX_BODY_BYTES))
  }

  if (edgeSecret) {
    app.use("/api/edge/*", limitBody(MAX_EDGE_BODY_BYTES))
    app.route("/api/edge", createEdgeRoutes({ db, secret: edgeSecret }))
  }

  app.get(TLS_CHECK_PATH, context => handleTlsCheck(db, context.req.query("domain")))

  const handleAuth = createAuthHandler(auth)
  const publicCors = cors({ origin: "*" })
  app.use((context, next) => (corsPaths.has(context.req.path) ? publicCors(context, next) : next()))
  app.on("GET", discoveryPaths, context => handleAuth(context.req.raw))
  app.on(["GET", "POST"], "/api/auth/*", context => handleAuth(context.req.raw))

  // The dashboard's `<img>` tags load this, so the session cookie is the only credential.
  app.get("/api/favicon", async context => {
    const session = await findSession(auth, context.req.raw.headers)

    if (!session) {
      return context.body(null, 401, { "cache-control": "no-store" })
    }

    const favicon = await favicons.findFavicon(context.req.query("hostname") ?? "")

    if (favicon === "busy") {
      return context.body(null, 503, { "cache-control": "no-store" })
    }

    if (!favicon) {
      return context.body(null, 404, {
        "cache-control": `private, max-age=${MISS_TTL_MS / 1000}`,
      })
    }

    return context.body(favicon.body, 200, {
      ...IMAGE_HEADERS,
      "content-type": favicon.contentType,
      "cache-control": `private, max-age=${ICON_TTL_MS / 1000}`,
    })
  })

  // Like the favicon route, `<img>` tags load this, so it reads the session cookie.
  app.get("/api/workspaces/:workspaceId/icon", async context => {
    const session = await findSession(auth, context.req.raw.headers)

    if (!session) {
      return context.body(null, 401, { "cache-control": "no-store" })
    }

    const icon = await db.workspaceIcon.findFirst({
      where: {
        workspaceId: context.req.param("workspaceId"),
        workspace: { memberships: { some: { userId: session.user.id } } },
      },
    })

    if (!icon) {
      return context.body(null, 404, { "cache-control": "no-store" })
    }

    const isCurrent = context.req.query("v") === icon.hash

    return context.body(new Uint8Array(icon.body), 200, {
      ...IMAGE_HEADERS,
      "content-type": icon.contentType,
      "cache-control": isCurrent
        ? `private, max-age=${CURRENT_ICON_TTL_S}, immutable`
        : "private, no-cache",
    })
  })

  app.all("/api/rpc/*", async context => {
    const { matched, response } = await rpcHandler.handle(context.req.raw, {
      prefix: "/api/rpc",
      context: getHandlerContext(context.req.raw, context.env, context.req.raw.headers),
    })

    return matched ? response : context.notFound()
  })

  app.get("/api/v1/openapi.json", async context => context.json(await getOpenApiDocument()))

  app.all("/api/v1/*", async context => {
    // This API has no CSRF check, so a browser's cookie must not sign a request in.
    const headers = new Headers(context.req.raw.headers)
    headers.delete("cookie")

    const key = headers.get(IDEMPOTENCY_KEY)
    const retry =
      key === null ? undefined : { key, mcp: context.env?.mcp === true, replayed: false }
    const { matched, response } = await restHandler.handle(context.req.raw, {
      prefix: "/api/v1",
      context: {
        ...getHandlerContext(context.req.raw, context.env, headers),
        bearerOnly: true,
        retry,
      },
    })

    if (matched) {
      if (retry?.replayed && response.ok) {
        markReplayed(response.headers)
      }
      return response
    }

    const error = new ORPCError("NOT_FOUND", { message: "That API path does not exist." })

    return context.json(error.toJSON(), 404)
  })

  const handleMcp = createMcpHandler(
    async request => app.fetch(request),
    auth.oauth.challenge,
    analytics.toolTracker,
  )
  app.all("/mcp", cors(mcpCors), context => handleMcp(context.req.raw))

  if (dashboard) {
    // Hono answers HEAD from this route too. A path under `/api` never falls back to the page.
    app.get("*", context => {
      const { path } = context.req

      if (path === "/api" || path.startsWith("/api/")) {
        return context.notFound()
      }

      return dashboard.serve(path)
    })
  }

  return app
}
