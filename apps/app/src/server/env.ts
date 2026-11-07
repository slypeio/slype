import { fileURLToPath } from "node:url"

export const IS_PRODUCTION = process.env.NODE_ENV === "production"

// The main checkout's port. `devport run` sets another one in a worktree.
export const API_PORT = Number(process.env.API_PORT ?? 6771)

export const BETTER_AUTH_SECRET = process.env.BETTER_AUTH_SECRET
export const BETTER_AUTH_URL = process.env.BETTER_AUTH_URL

// Comma-separated proxy IPs or CIDR ranges. Empty means clients reach the app directly.
export const TRUSTED_PROXIES = (process.env.TRUSTED_PROXIES ?? "")
  .split(",")
  .map(entry => entry.trim())
  .filter(Boolean)

// Comma-separated Dub API keys, one per Dub workspace, for `bun run import:dub`.
export const DUB_API_KEYS = (process.env.DUB_API_KEYS ?? "")
  .split(",")
  .map(key => key.trim())
  .filter(Boolean)

// The country database. A missing file only leaves the country of each click empty.
export const COUNTRY_DATABASE_PATH =
  process.env.COUNTRY_DATABASE_PATH ??
  fileURLToPath(new URL("../../data/country.mmdb", import.meta.url))
