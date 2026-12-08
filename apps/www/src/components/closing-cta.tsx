import { ButtonLink, GithubButtonLink } from "~/components/button-link"
import { SectionTitle } from "~/components/section-header"
import { SECTION_IDS } from "~/lib/links"

export function ClosingCta() {
  return (
    <section className="border-t border-edge-subtle bg-surface py-16 text-center md:py-24">
      <div className="site-container flex flex-col items-center">
        <SectionTitle title="Own your short links." subtitle="Run Slype on your own server." />
        <div className="mt-8 flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <ButtonLink href={`#${SECTION_IDS.selfHost}`} variant="primary">
            Self-host with Docker
          </ButtonLink>
          <GithubButtonLink>Star on GitHub</GithubButtonLink>
        </div>
      </div>
    </section>
  )
}
