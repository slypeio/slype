import { OpenAPIHandler } from "@orpc/openapi/fetch"
import { onError, ORPCError } from "@orpc/server"
import { RPCHandler } from "@orpc/server/fetch"
import { SimpleCsrfProtectionHandlerPlugin } from "@orpc/server/plugins"
import { Hono } from "hono"
import { handleTlsCheck, TLS_CHECK_PATH } from "~/server/domains/tls-check"
import type { Context } from "~/server/rpc/procedures"
import { appRouter, restRouter } from "~/server/rpc/router"

// A refusal is an answer, so only unexpected failures reach the log.
function logUnexpectedError(error: unknown) {
  if (!(error instanceof ORPCError) || error.status >= 500) {
    console.error(error)
  }
}

interface RequestServer {
  timeout?(request: Request, seconds: number): void
}

export function createApp({
  db,
  auth,
  linkLookup,
  domains,
  dubFetch,
}: Omit<Context, "headers" | "keepRequestOpen">) {
  const app = new Hono<{ Bindings: RequestServer }>()

  const rpcHandler = new RPCHandler(appRouter, {
    plugins: [new SimpleCsrfProtectionHandlerPlugin()],
    interceptors: [onError(logUnexpectedError)],
  })
  const restHandler = new OpenAPIHandler(restRouter, {
    interceptors: [onError(logUnexpectedError)],
  })

  // Liveness only: the process is up and serving. It checks no dependency.
  app.get("/api/health", context => {
    return context.json({ status: "ok" })
  })

  app.get(TLS_CHECK_PATH, context => handleTlsCheck(db, context.req.query("domain")))

  app.on(["GET", "POST"], "/api/auth/*", context => auth.handler(context.req.raw))

  app.all("/api/rpc/*", async context => {
    const { matched, response } = await rpcHandler.handle(context.req.raw, {
      prefix: "/api/rpc",
      context: {
        db,
        auth,
        linkLookup,
        domains,
        dubFetch,
        keepRequestOpen: () => context.env?.timeout?.(context.req.raw, 0),
        headers: context.req.raw.headers,
      },
    })

    return matched ? response : context.notFound()
  })

  app.all("/api/v1/*", async context => {
    // This API has no CSRF check, so a browser's cookie must not sign a request in.
    const headers = new Headers(context.req.raw.headers)
    headers.delete("cookie")

    const { matched, response } = await restHandler.handle(context.req.raw, {
      prefix: "/api/v1",
      context: {
        db,
        auth,
        linkLookup,
        domains,
        dubFetch,
        keepRequestOpen: () => context.env?.timeout?.(context.req.raw, 0),
        headers,
        apiKeyOnly: true,
      },
    })

    if (matched) {
      return response
    }

    const error = new ORPCError("NOT_FOUND", { message: "That API path does not exist." })

    return context.json(error.toJSON(), 404)
  })

  return app
}
