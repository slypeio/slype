import { resolve, sep } from "node:path"

export interface DashboardFiles {
  serve(pathname: string): Promise<Response>
}

// Vite names every file under `/assets/` after its content, so a new build never reuses a URL.
const ASSET_PREFIX = "/assets/"
const ASSET_CACHE = "public, max-age=31536000, immutable"

// The page itself must be checked on every load, or a browser keeps an old build's asset names.
const PAGE_HEADERS = {
  "cache-control": "no-cache",
  "content-security-policy": "frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
}

function createNotFound() {
  return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } })
}

/** A missing path with a file extension is a missing file. Any other path is a dashboard route. */
function isFilePath(pathname: string) {
  return pathname.split("/").at(-1)?.includes(".") ?? false
}

/**
 * Serves the built dashboard from `root`. A path with no file of its own gets `index.html`, so a
 * deep link such as `/links/abc` opens the app, which then reads the route from the URL.
 */
export function createDashboardFiles(root: string): DashboardFiles {
  const rootPath = resolve(root)
  const index = resolve(rootPath, "index.html")

  /** Finds the file for a request path, and never one outside `root`. */
  async function findFile(pathname: string) {
    let path: string

    try {
      path = resolve(rootPath, `.${decodeURIComponent(pathname)}`)
    } catch {
      return null
    }

    if (!path.startsWith(`${rootPath}${sep}`) || path.includes("\0")) {
      return null
    }

    const file = Bun.file(path)

    // A directory does not count as existing, so `/` and `/assets` fall through to the page.
    return (await file.exists()) ? { path, file } : null
  }

  async function servePage() {
    const file = Bun.file(index)

    return (await file.exists()) ? new Response(file, { headers: PAGE_HEADERS }) : createNotFound()
  }

  return {
    async serve(pathname) {
      const found = await findFile(pathname)

      if (found && found.path !== index) {
        const cacheControl = pathname.startsWith(ASSET_PREFIX) ? ASSET_CACHE : "no-cache"

        return new Response(found.file, {
          headers: { "cache-control": cacheControl, "x-content-type-options": "nosniff" },
        })
      }

      if (!found && isFilePath(pathname)) {
        return createNotFound()
      }

      return servePage()
    },
  }
}
