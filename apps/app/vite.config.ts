import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv } from "vite"

// The API reads the root `.env` too, so a port set there moves both servers. The process
// environment wins over the file, which is how `devport run` sets a worktree's ports.
const rootEnv = loadEnv("development", fileURLToPath(new URL("../..", import.meta.url)), [
  "API_PORT",
  "APP_PORT",
])
const API_PORT = Number(rootEnv.API_PORT ?? 6771)
const APP_PORT = Number(rootEnv.APP_PORT ?? 6773)

export default defineConfig({
  plugins: [
    tanstackRouter({
      routesDirectory: "src/web/routes",
      generatedRouteTree: "src/web/routeTree.gen.ts",
      quoteStyle: "double",
      autoCodeSplitting: true,
    }),
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: { "~": fileURLToPath(new URL("src", import.meta.url)) },
    // The linked `@dirstack/ui` resolves imports from the Highseat checkout, so anything that holds
    // module state must come from this app, or the page loads two copies of it.
    dedupe: ["react", "react-dom", "@base-ui/react", "@tanstack/react-form", "sonner"],
  },
  server: {
    port: APP_PORT,
    // BETTER_AUTH_URL is pinned to this port, so fail instead of picking another.
    strictPort: true,
    // The linked `@dirstack/ui` and its fonts live outside this repo.
    fs: { allow: ["../..", join(homedir(), "sites/highseat")] },
    // `changeOrigin` stays off, so the API sees the host the browser used.
    proxy: {
      "/api": { target: `http://localhost:${API_PORT}`, changeOrigin: false },
    },
  },
})
