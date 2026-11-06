import type { DubLink, DubRequestInit } from "~/server/importers/dub/client"

interface FakeWorkspace {
  name?: string
  slug?: string
  domains?: { slug: string; notFoundUrl?: string | null; archived?: boolean }[]
  tags?: string[]
  links?: DubLink[]
}

interface RecordedRequest {
  method: string
  url: string
  authorization: string | undefined
}

/** A Dub link as the API returns it, with only the interesting fields set by each test. */
export function createDubLink(link: Partial<DubLink> & { domain: string; key: string }): DubLink {
  return {
    id: `link_${link.domain}_${link.key}`,
    workspaceId: "ws_acme",
    url: "https://acme.com/pricing",
    clicks: 0,
    createdAt: "2026-01-15T10:00:00.000Z",
    tags: [],
    ...link,
  }
}

function getPage<Item>(items: Item[], query: URLSearchParams) {
  const page = Number(query.get("page") ?? 1)
  const pageSize = Number(query.get("pageSize") ?? 100)

  return items.slice((page - 1) * pageSize, page * pageSize)
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

/**
 * Dub's API held in memory, one workspace per API key, so tests never reach the real service.
 * Links come back newest first, and the `startingAfter` cursor is not implemented on purpose.
 */
export function createFakeDub() {
  const workspaces = new Map<string, FakeWorkspace>()
  const requests: RecordedRequest[] = []
  const state = { failure: undefined as Error | undefined, body: undefined as string | undefined }

  async function fetch(url: string, init: DubRequestInit) {
    const { pathname, searchParams } = new URL(url)
    const authorization = init.headers.authorization

    requests.push({ method: init.method, url, authorization })

    if (state.failure) {
      throw state.failure
    }

    if (state.body) {
      return new Response(state.body)
    }

    const workspace = workspaces.get(authorization?.replace("Bearer ", "") ?? "")

    if (!workspace) {
      return json({ error: { code: "unauthorized" } }, 401)
    }

    const { name = "Acme", slug = "acme", domains = [], tags = [], links = [] } = workspace
    const shownLinks = links.filter(
      link => searchParams.get("showArchived") === "true" || !link.archived,
    )

    if (pathname === "/domains") {
      if (Number(searchParams.get("pageSize")) > 50) {
        return json({ error: { code: "unprocessable_entity" } }, 422)
      }

      const isArchived = searchParams.get("archived") === "true"

      return json(
        getPage(
          domains.filter(domain => Boolean(domain.archived) === isArchived),
          searchParams,
        ),
      )
    }

    if (pathname === "/tags") {
      return json(
        getPage(
          tags.map(tag => ({ name: tag })),
          searchParams,
        ),
      )
    }

    if (pathname === "/links/count") {
      return json(shownLinks.length)
    }

    if (pathname === "/links") {
      return json(getPage(shownLinks, searchParams))
    }

    if (pathname.startsWith("/workspaces/")) {
      return json({ id: pathname.split("/").at(-1), name, slug })
    }

    return json({ error: { code: "not_found" } }, 404)
  }

  return { fetch, requests, state, workspaces }
}
