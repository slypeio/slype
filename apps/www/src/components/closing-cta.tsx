import { ButtonLink } from "~/components/button-link"
import { GithubIcon } from "~/components/icons"
import { GITHUB_URL, SECTION_IDS } from "~/lib/links"

export function ClosingCta() {
  return (
    <section className="border-t border-edge-subtle bg-surface py-16 text-center md:py-24">
      <div className="site-container flex flex-col items-center">
        <h2 className="font-display text-3xl font-semibold tracking-tight text-balance md:text-4xl">
          <span className="block text-ink">Own your short links.</span>
          <span className="block text-ink-muted">Run Slype on your own server.</span>
        </h2>
        <div className="mt-8 flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <ButtonLink href={`#${SECTION_IDS.selfHost}`} primary>
            Self-host with Docker
          </ButtonLink>
          <ButtonLink href={GITHUB_URL} prefix={<GithubIcon className="size-4" />}>
            Star on GitHub
          </ButtonLink>
        </div>
      </div>
    </section>
  )
}
