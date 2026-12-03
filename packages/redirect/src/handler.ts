import type {
  ClickEvent,
  ClickStorage,
  CountryLookup,
  LinkLookup,
  RedirectDomain,
  RedirectLink,
  WaitUntil,
} from "./types"
import { parseUserAgent } from "./user-agent"

// Lookups for missing slugs and hostnames are cached, so these limits also bound that memory.
const MAX_SLUG_LENGTH = 2048
const MAX_HOSTNAME_LENGTH = 253

// A client can send a far longer header, and the click buffer holds thousands of these in memory.
const MAX_REFERRER_LENGTH = 2048

interface RedirectHandlerOptions {
  linkLookup: LinkLookup
  clickStorage: ClickStorage
  countryLookup?: CountryLookup // Without one, every click has an empty country.
}

interface ClickTarget {
  domain: RedirectDomain
  link: RedirectLink | null
}

interface RedirectResult {
  response: Response
  clickTarget?: ClickTarget
}

function createTextResponse(body: string, status: number, headers?: Record<string, string>) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", ...headers },
  })
}

function createNotFoundResponse() {
  return createTextResponse("Not found", 404)
}

/** Builds a 302, never a 301, because browsers cache a 301. */
function createRedirectResponse(url: string | null) {
  if (url === null || !URL.canParse(url)) {
    return
  }

  return Response.redirect(new URL(url).href, 302)
}

/** Returns the slug in a path, or nothing when the path cannot name a link. */
function parseSlug(pathname: string) {
  try {
    // One trailing slash comes off before decoding, so `%2F` stays part of the slug.
    const slug = decodeURIComponent(pathname.slice(1).replace(/\/$/, ""))

    // Postgres rejects a NUL byte in text, so a slug with one would fail as a server error.
    if (slug === "" || slug.length > MAX_SLUG_LENGTH || slug.includes("\0")) {
      return
    }

    return slug
  } catch {}
}

/**
 * Tells whether the browser fetched the link ahead of a click. Chrome sends `Sec-Purpose: prefetch`,
 * with `;prerender` or other parameters after it, and older browsers send `Purpose: prefetch`.
 */
function isPrefetch(request: Request) {
  const purpose = request.headers.get("sec-purpose") ?? request.headers.get("purpose")

  return purpose?.split(";")[0]?.trim().toLowerCase() === "prefetch"
}

function waitForNextTask() {
  return new Promise(resolve => {
    setTimeout(resolve, 0)
  })
}

/**
 * Reads the hostname a request was sent to, without its port or a trailing dot. A malformed `Host`
 * header leaves the request with no usable URL, so this returns nothing for one.
 */
export function findRequestHostname(request: Request) {
  return URL.parse(request.url)?.hostname.replace(/\.$/, "")
}

export function createRedirectHandler({
  linkLookup,
  clickStorage,
  countryLookup,
}: RedirectHandlerOptions) {
  function findCountry(request: Request) {
    try {
      return countryLookup?.findCountry(request) ?? null
    } catch {
      // The error can quote the visitor's IP address, so it stays out of the log.
      console.error("Could not find the country of a click")
      return null
    }
  }

  function createClick(request: Request, target: ClickTarget, clickedAt: Date): ClickEvent {
    return {
      linkId: target.link?.id ?? null,
      domainId: target.domain.id,
      clickedAt,
      country: findCountry(request),
      referrer: request.headers.get("referer")?.slice(0, MAX_REFERRER_LENGTH) ?? null,
      ...parseUserAgent(request.headers.get("user-agent")),
    }
  }

  function recordClick(request: Request, target: ClickTarget, waitUntil?: WaitUntil) {
    const clickedAt = new Date()

    // The timer lets the response leave first, so parsing and storage cannot delay it.
    const task = waitForNextTask()
      .then(() => clickStorage.record(createClick(request, target, clickedAt)))
      .catch((error: unknown) => {
        console.error("Could not record a click", error)
      })

    waitUntil?.(task)
  }

  async function resolveLinkRequest(domain: RedirectDomain, slug?: string) {
    const link = slug === undefined ? null : await linkLookup.findLink(domain, slug)

    if (link?.status === "blocked") {
      return { response: createTextResponse("This link has been blocked", 410) }
    }

    const response =
      link?.status === "active" ? createRedirectResponse(link.destination) : undefined

    if (link && response) {
      return { response, clickTarget: { domain, link } }
    }

    return { response: createRedirectResponse(domain.notFoundUrl) ?? createNotFoundResponse() }
  }

  async function resolveRequest(request: Request, hostname: string): Promise<RedirectResult> {
    const domain =
      hostname.length > MAX_HOSTNAME_LENGTH ? null : await linkLookup.findDomain(hostname)

    // Anyone can add a hostname to a workspace, so it serves nothing until ownership is proven.
    if (domain?.verificationStatus !== "verified") {
      return { response: createNotFoundResponse() }
    }

    const { pathname } = new URL(request.url)

    if (pathname !== "/") {
      return resolveLinkRequest(domain, parseSlug(pathname))
    }

    const response = createRedirectResponse(domain.rootUrl)

    if (!response) {
      return { response: createNotFoundResponse() }
    }

    return { response, clickTarget: { domain, link: null } }
  }

  return async function handleRedirect(request: Request, waitUntil?: WaitUntil) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return createTextResponse("Method not allowed", 405, { Allow: "GET, HEAD" })
    }

    const hostname = findRequestHostname(request)

    if (hostname === undefined) {
      return createTextResponse("Bad request", 400)
    }

    try {
      const { response, clickTarget } = await resolveRequest(request, hostname)

      // A HEAD request comes from a tool checking the link, and a prefetch from a browser
      // guessing the next page. Neither is a visitor.
      if (clickTarget && request.method === "GET" && !isPrefetch(request)) {
        recordClick(request, clickTarget, waitUntil)
      }

      return response
    } catch (error) {
      console.error("Could not look up a link", error)

      return createTextResponse("Service unavailable", 503)
    }
  }
}
