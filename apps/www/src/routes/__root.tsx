import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router"
import { Highseat } from "highseat/react"
import type { ReactNode } from "react"
import ogImage from "~/assets/og.png"
import { Footer } from "~/components/footer"
import { Nav } from "~/components/nav"
import { NotFoundPage } from "~/components/not-found-page"
import { env } from "~/env"
import { SITE_URL } from "~/lib/links"
import styles from "~/styles.css?url"

const DESCRIPTION =
  "Slype is an open source link shortener with custom domains, click stats, teams and an API. Self-host it with one Docker container plus Postgres."

const OG_IMAGE_ALT =
  "The Slype logo above the words: Short links on your own domains. Click stats, teams and an API."

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "Slype: the open source link shortener you can self-host" },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: "Slype" },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { property: "og:url", content: SITE_URL },
      { property: "og:site_name", content: "Slype" },
      // The home page card from the "Slype · Brand" Figma file, page 62 · Open Graph.
      { property: "og:image", content: `${SITE_URL}${ogImage}` },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: OG_IMAGE_ALT },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "stylesheet", href: styles },
      // The dashboard's icons, from the "Slype · Brand" Figma file.
      { rel: "icon", href: "/favicon.ico", sizes: "32x32" },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
    ],
  }),
  shellComponent: RootDocument,
  notFoundComponent: NotFoundPage,
})

interface RootDocumentProps {
  children: ReactNode
}

function RootDocument({ children }: RootDocumentProps) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="flex min-h-dvh flex-col">
        <Nav />
        <main className="flex flex-1 flex-col">{children}</main>
        <Footer />
        <Scripts />
        {env.VITE_HIGHSEAT_SITE && (
          <Highseat site={env.VITE_HIGHSEAT_SITE} src={env.VITE_HIGHSEAT_PATH} />
        )}
      </body>
    </html>
  )
}
