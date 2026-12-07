import { ArrowRightIcon } from "~/components/icons"
import { DUB_IMPORT_URL } from "~/lib/links"

export function DubBand() {
  return (
    <section className="pb-16 md:pb-24">
      <div className="site-container">
        <div className="flex flex-col gap-4 rounded-2xl border bg-surface p-6 md:flex-row md:items-center md:justify-between md:p-8">
          <div className="max-w-160">
            <h2 className="font-display text-xl font-semibold text-ink">Coming from Dub?</h2>
            <p className="mt-1.5 text-sm text-pretty text-ink-secondary">
              Bring your links along. The importer copies your domains, tags, links and their
              lifetime click totals, and a dry run shows what will change first.
            </p>
          </div>
          <a
            href={DUB_IMPORT_URL}
            className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-brand-ink hover:underline"
          >
            Read the import guide
            <ArrowRightIcon className="size-3.5" />
          </a>
        </div>
      </div>
    </section>
  )
}
