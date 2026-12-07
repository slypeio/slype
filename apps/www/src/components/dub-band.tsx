import { ArrowRightIcon } from "~/components/icons"
import { DUB_IMPORT_URL } from "~/lib/links"

export function DubBand() {
  return (
    <section className="pb-16 md:pb-24">
      <div className="site-container">
        <div className="flex flex-col gap-6 rounded-2xl border bg-surface p-6 md:flex-row md:items-center md:justify-between md:gap-10 md:p-10">
          <div className="flex max-w-150 flex-col gap-3">
            <h2 className="font-display text-2xl leading-tight font-semibold tracking-tight text-ink">
              Coming from Dub?
            </h2>
            <p className="text-base leading-7 text-pretty text-ink-secondary">
              Bring your links along. The importer copies your domains, tags, links and their
              lifetime click totals, and a dry run shows what will change first.
            </p>
          </div>
          <a
            href={DUB_IMPORT_URL}
            className="flex shrink-0 items-center gap-1.5 self-start text-sm font-medium text-brand-ink hover:underline md:self-center"
          >
            Read the import guide
            <ArrowRightIcon className="size-3.5" />
          </a>
        </div>
      </div>
    </section>
  )
}
