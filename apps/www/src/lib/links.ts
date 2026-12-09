/** Where the site's links lead. Every page of the docs lives in the repo on GitHub. */

/** The site's own origin, for the URLs that crawlers need in full. */
export const SITE_URL = "https://slype.io"

export const GITHUB_URL = "https://github.com/slypeio/slype"

const DOCS_URL = `${GITHUB_URL}/blob/main/docs`

export const SELF_HOSTING_URL = `${DOCS_URL}/self-hosting.md`
export const DUB_IMPORT_URL = `${DOCS_URL}/importing-from-dub.md`
const RELEASES_URL = `${GITHUB_URL}/releases`
const CONTRIBUTING_URL = `${GITHUB_URL}/blob/main/CONTRIBUTING.md`
export const LICENSE_URL = `${GITHUB_URL}/blob/main/LICENSE`

/** The notice on what happens to the waitlist's addresses, linked under the form and in the footer. */
export const WAITLIST_PRIVACY_PATH = "/waitlist-privacy"

export const CONTACT_EMAIL = "hello@slype.io"
export const TURNSTILE_PRIVACY_URL = "https://www.cloudflare.com/turnstile-privacy-policy/"

/** The Slype Cloud dashboard. */
export const CLOUD_URL = "https://app.slype.io"

/** The anchors of the page's sections, which the nav and the buttons point at. */
export const SECTION_IDS = {
  features: "features",
  selfHost: "self-host",
  cloud: "cloud",
} as const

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
    title: "Project",
    links: [
      { label: "GitHub", href: GITHUB_URL },
      { label: "Releases", href: RELEASES_URL },
      { label: "Contributing", href: CONTRIBUTING_URL },
    ],
  },
  // Privacy, Terms and Report abuse each need their page before the cloud opens. A link without
  // one stays hidden.
  {
    title: "Legal",
    links: [
      { label: "Waitlist privacy", href: WAITLIST_PRIVACY_PATH },
      { label: "Privacy" },
      { label: "Terms" },
      { label: "Report abuse" },
    ],
  },
]

/** The footer's columns with only the links that lead somewhere, and no empty column. */
export function getFooterColumns() {
  return FOOTER_COLUMNS.map(column => ({
    ...column,
    links: column.links.filter((link): link is Required<FooterLink> => link.href !== undefined),
  })).filter(column => column.links.length > 0)
}
