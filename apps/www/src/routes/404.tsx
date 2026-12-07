import { createFileRoute } from "@tanstack/react-router"
import { NotFoundPage } from "~/components/not-found-page"

// Prerendered to `404.html`, which Cloudflare serves with a 404 status for every path no file
// matches. The route itself answers 200, so it stays out of search results.
export const Route = createFileRoute("/404")({
  head: () => ({ meta: [{ title: "Page not found" }, { name: "robots", content: "noindex" }] }),
  component: NotFoundPage,
})
