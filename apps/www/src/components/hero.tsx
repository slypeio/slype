import statsDark from "~/assets/stats-dark.webp"
import statsDark2x from "~/assets/stats-dark@2x.webp"
import statsLight from "~/assets/stats-light.webp"
import statsLight2x from "~/assets/stats-light@2x.webp"
import { BrowserFrame } from "~/components/browser-frame"
import { ButtonLink } from "~/components/button-link"
import { ArrowRightIcon, GithubIcon } from "~/components/icons"
import { env } from "~/env"
import { GITHUB_URL, LICENSE_URL, SECTION_IDS } from "~/lib/links"

const STATS_ALT =
  "The Slype dashboard showing 30 days of clicks for a workspace, with its busiest short links below the chart"

// The screenshot's drawn width: the 1120px column less its gutters and the frame's padding.
const STATS_SIZES = "(min-width: 1120px) 1050px, calc(100vw - 48px)"

/** The stats screen in the visitor's colour scheme. The browser downloads one file of one pair. */
function StatsImage() {
  return (
    <picture>
      <source
        media="(prefers-color-scheme: dark)"
        srcSet={`${statsDark} 1420w, ${statsDark2x} 2840w`}
        sizes={STATS_SIZES}
      />
      <img
        src={statsLight}
        srcSet={`${statsLight} 1420w, ${statsLight2x} 2840w`}
        sizes={STATS_SIZES}
        alt={STATS_ALT}
        width={1420}
        height={900}
        fetchPriority="high"
        className="h-auto w-full"
      />
    </picture>
  )
}

export function Hero() {
  return (
    <section className="overflow-hidden pt-14 pb-16 md:pt-24 md:pb-24">
      <div className="site-container flex flex-col items-center text-center">
        <a
          href={LICENSE_URL}
          className="flex items-center gap-2 rounded-full border bg-surface py-1 pr-3 pl-1 text-site-small text-ink-secondary shadow-control transition-colors hover:text-ink"
        >
          <span className="rounded-full bg-brand-subtle px-2 py-0.5 text-site-caption-strong text-brand-ink">
            AGPLv3
          </span>
          Open source, every feature included
          <ArrowRightIcon className="hidden size-3.5 sm:block" />
        </a>

        <h1 className="mt-6 max-w-4xl font-display text-site-display-mobile text-balance text-ink md:text-site-display md:text-pretty">
          The open source link shortener you can self-host.
        </h1>
        <p className="mt-5 max-w-150 text-site-lead-section text-ink-secondary md:mt-6 md:text-site-lead">
          Short links on your own domains, with click stats, teams and an API. Slype runs as one
          Docker container plus Postgres.
        </p>

        <div className="mt-8 flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <ButtonLink href={`#${SECTION_IDS.selfHost}`} primary>
            Self-host with Docker
          </ButtonLink>
          {env.VITE_TURNSTILE_SITE_KEY ? (
            <ButtonLink href={`#${SECTION_IDS.cloud}`}>Join the cloud waitlist</ButtonLink>
          ) : (
            <ButtonLink href={GITHUB_URL} prefix={<GithubIcon className="size-4" />}>
              Star on GitHub
            </ButtonLink>
          )}
        </div>
        <p className="mt-4 text-site-note text-ink-muted">
          Free to self-host. No Cloudflare, Stripe or Google account needed.
        </p>
      </div>

      <div className="site-container mt-12 md:mt-16">
        <BrowserFrame url="app.slype.io/stats">
          <StatsImage />
        </BrowserFrame>
      </div>
    </section>
  )
}
