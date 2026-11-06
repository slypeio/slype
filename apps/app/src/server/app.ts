import { onError, ORPCError } from "@orpc/server"
import { RPCHandler } from "@orpc/server/fetch"
import { SimpleCsrfProtectionHandlerPlugin } from "@orpc/server/plugins"
import { Hono } from "hono"
import type { Context } from "~/server/rpc/procedures"
import { appRouter } from "~/server/rpc/router"

export function createApp({ db, auth }: Omit<Context, "headers">) {
  const app = new Hono()

  const rpcHandler = new RPCHandler(appRouter, {
    plugins: [new SimpleCsrfProtectionHandlerPlugin()],
    interceptors: [
      onError(error => {
        // A refusal is an answer, so only unexpected failures reach the log.
        if (!(error instanceof ORPCError) || error.status >= 500) {
          console.error(error)
        }
      }),
    ],
  })

  // Liveness only: the process is up and serving. It checks no dependency.
  app.get("/api/health", context => {
    return context.json({ status: "ok" })
  })

  app.on(["GET", "POST"], "/api/auth/*", context => auth.handler(context.req.raw))

  app.all("/api/rpc/*", async context => {
    const { matched, response } = await rpcHandler.handle(context.req.raw, {
      prefix: "/api/rpc",
      context: { db, auth, headers: context.req.raw.headers },
    })

    return matched ? response : context.notFound()
  })

  return app
}
