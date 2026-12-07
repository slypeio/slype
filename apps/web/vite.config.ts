import { fileURLToPath } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv } from "vite"

// The API reads the root `.env` too, so a port set there moves both servers. The process
// environment wins over the file, so a script that runs several checkouts can set each one's ports.
const rootEnv = loadEnv("development", fileURLToPath(new URL("../..", import.meta.url)), [
  "API_PORT",
  "APP_PORT",
])
const API_PORT = Number(rootEnv.API_PORT ?? 6771)
const APP_PORT = Number(rootEnv.APP_PORT ?? 6773)

export default defineConfig({
  plugins: [
    tanstackRouter({ quoteStyle: "double", autoCodeSplitting: true }),
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: { "~": fileURLToPath(new URL("src", import.meta.url)) },
  },
  server: {
    port: APP_PORT,
    // BETTER_AUTH_URL is pinned to this port, so fail instead of picking another.
    strictPort: true,
    // `changeOrigin` stays off, so the API sees the host the browser used.
    proxy: {
      "/api": { target: `http://localhost:${API_PORT}`, changeOrigin: false },
    },
  },
})
