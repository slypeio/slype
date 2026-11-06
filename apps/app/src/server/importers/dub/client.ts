import { z } from "zod"

const API_URL = "https://api.dub.co"
const PAGE_SIZE = 100
const DOMAIN_PAGE_SIZE = 50 // Dub answers 422 to anything larger on `/domains`.
const MAX_PAGES = 1000
const MAX_RATE_LIMIT_RETRIES = 3
const MAX_RATE_LIMIT_WAIT_MS = 60_000
const REQUEST_TIMEOUT_MS = 30_000

// A `Retry-After` above this is a timestamp in milliseconds, which is what Dub sends.
const MIN_TIMESTAMP_MS = 1_000_000_000_000

/** The only way this importer reaches Dub. The init type has no field for another HTTP method. */
export type DubFetch = (url: string, init: DubRequestInit) => Promise<Response>

export interface DubRequestInit {
  method: "GET"
  headers: Record<string, string>
  redirect: "error"
  signal: AbortSignal
}

interface DubClientOptions {
  apiKey: string
  fetch: DubFetch
  wait?: (milliseconds: number) => Promise<unknown>
}

/**
 * Printable ASCII only. `fetch` quotes a header it refuses in its error message, so a key that is
 * not a legal header value must never get as far as a request.
 */
export const dubApiKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[\x21-\x7e]+$/, "An API key holds only printable ASCII characters.")

const workspaceSchema = z.object({ id: z.string(), name: z.string(), slug: z.string() })

const domainSchema = z.object({
  slug: z.string(),
  notFoundUrl: z.string().nullish(),
})

const tagSchema = z.object({ name: z.string() })

const linkSchema = z.object({
  id: z.string(),
  workspaceId: z.string().nullish(),
  domain: z.string(),
  key: z.string(),
  url: z.string(),
  archived: z.boolean().nullish(),
  disabledAt: z.string().nullish(),
  expiresAt: z.string().nullish(),
  password: z.string().nullish(),
  geo: z.record(z.string(), z.unknown()).nullish(),
  ios: z.string().nullish(),
  android: z.string().nullish(),
  rewrite: z.boolean().nullish(),
  proxy: z.boolean().nullish(),
  trackConversion: z.boolean().nullish(),
  testVariants: z.array(z.unknown()).nullish(),
  folderId: z.string().nullish(),
  title: z.string().nullish(),
  comments: z.string().nullish(),
  clicks: z.number().int().nonnegative(),
  createdAt: z.string(),
  tags: z.array(tagSchema).nullish(),
})

export type DubWorkspace = z.infer<typeof workspaceSchema>
export type DubDomain = z.infer<typeof domainSchema>
export type DubTag = z.infer<typeof tagSchema>
export type DubLink = z.infer<typeof linkSchema>

/** Everything the importer reads from one Dub workspace. */
export interface DubSnapshot {
  workspace: DubWorkspace | null // Null on a workspace with no links, because links carry its ID.
  domains: DubDomain[]
  tags: DubTag[]
  links: DubLink[]
}

/** Dub refused a request or answered with something the importer cannot read. */
export class DubApiError extends Error {
  readonly status: number | undefined

  constructor(message: string, status?: number) {
    super(message)
    this.name = "DubApiError"
    this.status = status
  }
}

/** Checks keys from the environment. The error names the position, so it never quotes a key. */
export function parseDubApiKeys(keys: string[]) {
  return keys.map((key, index) => {
    const parsed = dubApiKeySchema.safeParse(key)

    if (!parsed.success) {
      throw new Error(`Key ${index + 1} in DUB_API_KEYS is not a valid API key.`)
    }

    return parsed.data
  })
}

/** Dub sends a timestamp in `Retry-After`, where the HTTP standard uses a number of seconds. */
function getRetryDelay(retryAfter: string | null) {
  const value = Number(retryAfter)

  if (!retryAfter || !Number.isFinite(value) || value < 0) {
    return 1000
  }

  const delay = value > MIN_TIMESTAMP_MS ? value - Date.now() : value * 1000

  return Math.max(delay, 0)
}

/**
 * Reads a Dub workspace with one API key. A Dub key belongs to one workspace. The client is
 * read-only by construction: its only request is a `GET`, and it exposes no other way to call Dub.
 */
export function createDubClient({ apiKey, fetch, wait = Bun.sleep }: DubClientOptions) {
  // The original errors stay here on purpose. One from `fetch` can quote the Authorization header,
  // so neither its message nor a `cause` may travel towards a log.
  async function send(url: string, path: string) {
    try {
      return await fetch(url, {
        method: "GET",
        headers: { authorization: `Bearer ${apiKey}` },
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch {
      throw new DubApiError(`Could not reach Dub for ${path}.`)
    }
  }

  async function readJson(response: Response, path: string): Promise<unknown> {
    try {
      return await response.json()
    } catch {
      throw new DubApiError(`Dub sent an unreadable response for ${path}.`)
    }
  }

  async function get<Schema extends z.ZodType>(
    path: string,
    query: Record<string, string | number | boolean>,
    schema: Schema,
  ): Promise<z.infer<Schema>> {
    const url = new URL(path, API_URL)

    for (const [name, value] of Object.entries(query)) {
      url.searchParams.set(name, String(value))
    }

    for (let attempt = 0; ; attempt += 1) {
      const response = await send(url.href, path)

      if (response.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
        const delay = getRetryDelay(response.headers.get("retry-after"))

        if (delay <= MAX_RATE_LIMIT_WAIT_MS) {
          await wait(delay)
          continue
        }
      }

      if (!response.ok) {
        throw new DubApiError(`Dub answered ${response.status} for ${path}.`, response.status)
      }

      const parsed = schema.safeParse(await readJson(response, path))

      if (!parsed.success) {
        throw new DubApiError(`Dub sent an unexpected response for ${path}.`)
      }

      return parsed.data
    }
  }

  /**
   * Reads every page by number. Dub's `startingAfter` cursor is not used, because it silently
   * skipped links in a workspace with more than one page.
   */
  async function getAllPages<Item>(
    path: string,
    query: Record<string, string | number | boolean>,
    itemSchema: z.ZodType<Item>,
    pageSize = PAGE_SIZE,
  ) {
    const items: Item[] = []

    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const pageItems = await get(path, { ...query, page, pageSize }, z.array(itemSchema))

      items.push(...pageItems)

      if (pageItems.length < pageSize) {
        break
      }
    }

    return items
  }

  async function getLinks() {
    const query = { showArchived: true }
    const links = await getAllPages("/links", query, linkSchema)
    const unique = [...new Map(links.map(link => [link.id, link])).values()]
    const total = await get("/links/count", query, z.number().int())

    // A short read would look like a clean import with links missing from it.
    if (unique.length !== total) {
      throw new DubApiError(`Dub listed ${unique.length} links but counts ${total}. Try again.`)
    }

    return unique
  }

  async function getDomains() {
    // Dub leaves archived domains out by default, and their links must not look unowned.
    const active = await getAllPages("/domains", {}, domainSchema, DOMAIN_PAGE_SIZE)
    const archived = await getAllPages(
      "/domains",
      { archived: true },
      domainSchema,
      DOMAIN_PAGE_SIZE,
    )

    return [...new Map([...active, ...archived].map(domain => [domain.slug, domain])).values()]
  }

  async function getSnapshot(): Promise<DubSnapshot> {
    const domains = await getDomains()
    const tags = await getAllPages("/tags", {}, tagSchema)
    const links = await getLinks()
    const workspaceId = links.find(link => link.workspaceId)?.workspaceId
    const workspace = workspaceId
      ? await get(`/workspaces/${encodeURIComponent(workspaceId)}`, {}, workspaceSchema)
      : null

    return { workspace, domains, tags, links }
  }

  return { getSnapshot }
}
