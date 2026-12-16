/** Where the site's links lead. Every page of the docs lives in the repo on GitHub. */

/** The site's own origin, for the URLs that crawlers need in full. */
export const SITE_URL = "https://slype.io"

export const GITHUB_URL = "https://github.com/slypeio/slype"

const DOCS_URL = `${GITHUB_URL}/blob/main/docs`

export const SELF_HOSTING_URL = `${DOCS_URL}/self-hosting.md`
export const CUSTOM_DOMAINS_URL = `${DOCS_URL}/custom-domains.md`
export const DUB_IMPORT_URL = `${DOCS_URL}/importing-from-dub.md`
const RELEASES_URL = `${GITHUB_URL}/releases`
const CONTRIBUTING_URL = `${GITHUB_URL}/blob/main/CONTRIBUTING.md`
export const LICENSE_URL = `${GITHUB_URL}/blob/main/LICENSE`

/** The Slype Cloud dashboard. */
export const CLOUD_URL = "https://app.slype.io"

/** The anchors of the page's sections, which the nav and the buttons point at. */
export const SECTION_IDS = {
  features: "features",
  selfHost: "self-host",
  cloud: "cloud",
} as const

export const COMPARISONS = [
  { slug: "dub", name: "Dub" },
  { slug: "bitly", name: "Bitly" },
  { slug: "tly", name: "T.LY" },
  { slug: "rebrandly", name: "Rebrandly" },
  { slug: "tinyurl", name: "TinyURL" },
] as const

interface FooterLink {
  label: string
  /** Left out until the page exists, which hides the link. */
  href?: string
}

interface FooterColumn {
  title: string
  links: FooterLink[]
}

const FOOTER_COLUMNS: FooterColumn[] = [
  {
    title: "Product",
    links: [
      { label: "Features", href: `/#${SECTION_IDS.features}` },
      { label: "Self-hosting", href: SELF_HOSTING_URL },
      { label: "Cloud", href: `/#${SECTION_IDS.cloud}` },
      { label: "Import from Dub", href: DUB_IMPORT_URL },
    ],
  },
  {
    title: "Compare",
    links: COMPARISONS.map(({ slug, name }) => ({
      label: `Slype vs ${name}`,
      href: `/compare/${slug}`,
    })),
  },
  {
    title: "Project",
    links: [
      { label: "GitHub", href: GITHUB_URL },
      { label: "Releases", href: RELEASES_URL },
      { label: "Contributing", href: CONTRIBUTING_URL },
    ],
  },
  // Each needs its page before the cloud opens. A link without one stays hidden.
  {
    title: "Legal",
    links: [{ label: "Privacy" }, { label: "Terms" }, { label: "Report abuse" }],
  },
]

/** The footer's columns with only the links that lead somewhere, and no empty column. */
export function getFooterColumns() {
  return FOOTER_COLUMNS.map(column => ({
    ...column,
    links: column.links.filter((link): link is Required<FooterLink> => link.href !== undefined),
  })).filter(column => column.links.length > 0)
}
