import { fileURLToPath } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv, type Plugin } from "vite"
import { SITE_URL } from "./src/lib/links"

const ROOT = fileURLToPath(new URL("../..", import.meta.url))
const APP_DIR = fileURLToPath(new URL(".", import.meta.url))

// The root `.env` sets the dev ports of every app, and `devport run` overrides them in a worktree.
// The process environment wins over the file.
const rootEnv = loadEnv("development", ROOT, ["WWW_PORT"])
const WWW_PORT = Number(rootEnv.WWW_PORT ?? 6775)

/**
 * Answers the waitlist route in `vite dev` with the handler the Worker runs, so the form works
 * against a local Chute. The settings come from `apps/www/.env`, which `wrangler dev` reads too,
 * or from the process environment.
 */
function waitlistDevRoute(): Plugin {
  return {
    name: "www:waitlist-dev-route",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (!request.url?.startsWith("/api/")) {
          return next()
        }

        const { WAITLIST_PATH } = await server.ssrLoadModule("/src/lib/waitlist-path.ts")
        if (request.url !== WAITLIST_PATH) {
          return next()
        }

        const { handleWaitlist } = await server.ssrLoadModule("/src/lib/waitlist.ts")

        const chunks: Buffer[] = []
        for await (const chunk of request) {
          chunks.push(chunk as Buffer)
        }

        const answer: Response = await handleWaitlist(
          new Request(new URL(request.url, `http://${request.headers.host}`), {
            method: request.method,
            headers: new Headers(request.headers as Record<string, string>),
            body: request.method === "POST" ? Buffer.concat(chunks) : undefined,
          }),
          loadEnv("development", APP_DIR, ""),
        )

        response.statusCode = answer.status
        answer.headers.forEach((value, key) => response.setHeader(key, value))
        response.end(await answer.text())
      })
    },
  }
}

export default defineConfig({
  plugins: [
    tanstackStart({
      srcDirectory: "src",
      prerender: {
        enabled: true,
        crawlLinks: true,
        failOnError: true,
        // A link to a section, such as `/#cloud`, is the home page again, so it is no page of its
        // own and stays out of the sitemap.
        filter: page => {
          if (!page.path.includes("#")) {
            return true
          }
          page.sitemap = { exclude: true }
          return false
        },
      },
      // The 404 page is written as `404.html`, the file Cloudflare answers a miss with.
      pages: [
        { path: "/404", prerender: { autoSubfolderIndex: false }, sitemap: { exclude: true } },
      ],
      sitemap: { enabled: true, host: SITE_URL },
    }),
    react(),
    tailwindcss(),
    waitlistDevRoute(),
  ],
  // The dashboard's favicons and app icons, served at the site root.
  publicDir: "../web/public",
  resolve: {
    alias: { "~": fileURLToPath(new URL("src", import.meta.url)) },
  },
  server: { port: WWW_PORT, strictPort: true },
  // The build prerenders through a preview server in its own process. On `localhost`, Node gives each
  // address 500 ms to connect, and a busy build can miss that. A single address has no such limit.
  preview: { host: "127.0.0.1" },
})
