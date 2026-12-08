import { createFileRoute } from "@tanstack/react-router"
import { NotFoundPage } from "~/components/not-found-page"

// Prerendered to `404.html`, which Cloudflare serves with a 404 status for every path no file
// matches. `/404` itself answers 200, so `noindex` keeps it out of search results.
export const Route = createFileRoute("/404")({
  head: () => ({ meta: [{ title: "Page not found" }, { name: "robots", content: "noindex" }] }),
  component: NotFoundPage,
})
