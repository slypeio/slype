import { OpenAPIHandler } from "@orpc/openapi/fetch"
import { onError, ORPCError } from "@orpc/server"
import { RPCHandler } from "@orpc/server/fetch"
import { SimpleCsrfProtectionHandlerPlugin } from "@orpc/server/plugins"
import { Hono } from "hono"
import { createEdgeRoutes } from "./edge"
import { findSession } from "./lib/auth"
import { appRouter, restRouter } from "./orpc/index"
import type { Context } from "./orpc/procedures"
import type { DashboardFiles } from "./services/dashboard"
import { handleTlsCheck, TLS_CHECK_PATH } from "./services/domains/tls-check"
import { type FaviconService, ICON_TTL_MS, MISS_TTL_MS } from "./services/favicons"

interface RequestServer {
  timeout?(request: Request, seconds: number): void
}

interface AppServices extends Omit<Context, "headers" | "keepRequestOpen"> {
  favicons: FaviconService
  // The built dashboard. Without it, as in development where Vite serves the dashboard, every
  // path outside `/api` answers 404.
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

// A refusal is an answer, so only unexpected failures reach the log.
function logUnexpectedError(error: unknown) {
  if (!(error instanceof ORPCError) || error.status >= 500) {
    console.error(error)
  }
}

export function createApp({
  db,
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

  if (edgeSecret) {
    app.route("/api/edge", createEdgeRoutes({ db, secret: edgeSecret }))
  }

  app.get(TLS_CHECK_PATH, context => handleTlsCheck(db, context.req.query("domain")))

  app.on(["GET", "POST"], "/api/auth/*", context => auth.handler(context.req.raw))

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

  app.all("/api/v1/*", async context => {
    // This API has no CSRF check, so a browser's cookie must not sign a request in.
    const headers = new Headers(context.req.raw.headers)
    headers.delete("cookie")

    const { matched, response } = await restHandler.handle(context.req.raw, {
      prefix: "/api/v1",
      context: { ...getHandlerContext(context.req.raw, context.env, headers), apiKeyOnly: true },
    })

    if (matched) {
      return response
    }

    const error = new ORPCError("NOT_FOUND", { message: "That API path does not exist." })

    return context.json(error.toJSON(), 404)
  })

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
