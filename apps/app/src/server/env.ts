// The main checkout's port. `devport run` sets another one in a worktree.
export const API_PORT = Number(process.env.API_PORT ?? 6771)

export const BETTER_AUTH_SECRET = process.env.BETTER_AUTH_SECRET
export const BETTER_AUTH_URL = process.env.BETTER_AUTH_URL

// Comma-separated proxy IPs or CIDR ranges. Empty means clients reach the app directly.
export const TRUSTED_PROXIES = (process.env.TRUSTED_PROXIES ?? "")
  .split(",")
  .map(entry => entry.trim())
  .filter(Boolean)
