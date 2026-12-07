import { ButtonLink } from "~/components/button-link"
import { GithubIcon } from "~/components/icons"
import { Logo } from "~/components/logo"
import { CLOUD_URL, GITHUB_URL, SECTION_IDS, SELF_HOSTING_URL } from "~/lib/links"

const NAV_LINKS = [
  { label: "Features", href: `#${SECTION_IDS.features}` },
  { label: "Self-hosting", href: SELF_HOSTING_URL },
  { label: "Cloud", href: `#${SECTION_IDS.cloud}` },
]

/** The bar on top of every page. Under `md` only the logo and the GitHub button stay. */
export function Nav() {
  return (
    <header className="sticky top-0 z-40 border-b border-edge-subtle bg-canvas/85 backdrop-blur-md">
      <div className="site-container flex h-14 items-center gap-6 md:h-16">
        <a href="/" className="shrink-0" aria-label="Slype home">
          <Logo className="h-6 w-auto" />
        </a>

        <nav aria-label="Main" className="hidden md:block">
          <ul className="flex items-center gap-5 text-site-small text-ink-secondary">
            {NAV_LINKS.map(link => (
              <li key={link.label}>
                <a href={link.href} className="transition-colors hover:text-ink">
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="ml-auto flex items-center gap-4">
          <a
            href={CLOUD_URL}
            className="hidden text-site-small text-ink-secondary transition-colors hover:text-ink sm:block"
          >
            Sign in
          </a>
          <ButtonLink
            href={GITHUB_URL}
            prefix={<GithubIcon className="size-4" />}
            className="h-9 px-3.5 text-sm"
          >
            GitHub
          </ButtonLink>
        </div>
      </div>
    </header>
  )
}
