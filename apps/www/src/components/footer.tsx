import { Logo } from "~/components/logo"
import { getFooterColumns, LICENSE_URL } from "~/lib/links"

// The year the page was built, which for a prerendered page is the year it was deployed.
const YEAR = new Date().getFullYear()

export function Footer() {
  const columns = getFooterColumns()

  return (
    <footer className="border-t border-edge-subtle bg-surface">
      <div className="site-container py-12 md:py-16">
        <div className="flex flex-col gap-10 lg:flex-row lg:justify-between">
          <div className="flex max-w-72 flex-col gap-3">
            <Logo className="h-6 w-fit" />
            <p className="text-site-note text-ink-secondary">
              The open source link shortener. Free to self-host under the{" "}
              <a href={LICENSE_URL} className="underline decoration-current/40 hover:text-ink">
                AGPLv3
              </a>
              .
            </p>
          </div>

          <div className="grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3 md:gap-x-10 lg:gap-x-14">
            {columns.map(column => (
              <div key={column.title} className="flex flex-col gap-3">
                <h2 className="text-site-label text-ink">{column.title}</h2>
                <ul className="flex flex-col gap-2.5 text-site-small">
                  {column.links.map(link => (
                    <li key={link.label}>
                      <a
                        href={link.href}
                        className="text-ink-secondary transition-colors hover:text-ink"
                      >
                        {link.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <p className="mt-12 border-t border-edge-subtle pt-6 text-site-caption text-ink-muted">
          © {YEAR} Slype
        </p>
      </div>
    </footer>
  )
}
