import { ButtonLink } from "~/components/button-link"
import { CheckIcon, GithubIcon } from "~/components/icons"
import { SectionHeader } from "~/components/section-header"
import { WaitlistForm } from "~/components/waitlist-form"
import { env } from "~/env"
import { GITHUB_URL, SECTION_IDS, SELF_HOSTING_URL } from "~/lib/links"

const SELF_HOSTED_POINTS = [
  "Every feature, with no plan limits",
  "Your server and your data",
  "Redirects served by your own server",
  "Upgrade by pulling a new image",
]

const CLOUD_POINTS = [
  "Every feature, from the same code",
  "Redirects served from Cloudflare's network",
  "Short links on slype.link or your own domains",
  "No server to run or upgrade",
]

function Points({ points }: { points: string[] }) {
  return (
    <ul className="mt-5 flex flex-col gap-2.5 text-site-body-card text-ink-secondary">
      {points.map(point => (
        <li key={point} className="flex gap-2.5">
          <CheckIcon className="mt-0.75 size-4 shrink-0 text-ink-muted" />
          {point}
        </li>
      ))}
    </ul>
  )
}

export function HostingSection() {
  const siteKey = env.VITE_TURNSTILE_SITE_KEY

  return (
    <section id={SECTION_IDS.cloud} className="scroll-mt-16 py-16 md:py-24">
      <div className="site-container">
        <SectionHeader
          eyebrow="Hosting"
          title="Same code, two ways to run it."
          subtitle="Only the hosting differs."
        />
        <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2">
          <article className="flex flex-col rounded-2xl border bg-surface p-6">
            <h3 className="font-display text-site-title text-ink">Self-hosted</h3>
            <p className="mt-1 text-site-small text-ink-muted">Free, under the AGPLv3</p>
            <Points points={SELF_HOSTED_POINTS} />
            <ButtonLink href={SELF_HOSTING_URL} className="mt-auto self-start">
              Read the guide
            </ButtonLink>
          </article>

          <article className="flex flex-col rounded-2xl border border-brand-edge bg-surface p-6">
            <h3 className="font-display text-site-title text-ink">Slype Cloud</h3>
            <p className="mt-1 text-site-small text-ink-muted">Invite-only for now</p>
            <Points points={CLOUD_POINTS} />
            <div className="mt-auto pt-8">
              {siteKey ? (
                <>
                  <p className="mb-3 text-site-body-card text-ink-secondary">
                    Leave your email and we'll write when the cloud opens to more people.
                  </p>
                  <WaitlistForm siteKey={siteKey} />
                </>
              ) : (
                <ButtonLink href={GITHUB_URL} prefix={<GithubIcon className="size-4" />}>
                  Follow on GitHub
                </ButtonLink>
              )}
            </div>
          </article>
        </div>
      </div>
    </section>
  )
}
