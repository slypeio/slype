import type { ReactNode } from "react"
import { CONTACT_EMAIL, TURNSTILE_PRIVACY_URL } from "~/lib/links"

const UPDATED = "December 9, 2026"

interface Section {
  title: string
  body: ReactNode
}

const linkClass = "text-ink underline decoration-current/40 hover:decoration-current"

const contact = (
  <a href={`mailto:${CONTACT_EMAIL}`} className={linkClass}>
    {CONTACT_EMAIL}
  </a>
)

const SECTIONS: Section[] = [
  {
    title: "Who handles your data",
    body: (
      <p>
        Piotr Kulpiński runs Slype and decides what happens to the waitlist data. Write to {contact}{" "}
        with any question or request about it.
      </p>
    ),
  },
  {
    title: "What we collect",
    body: (
      <>
        <p>
          Your email address, and the time you signed up and confirmed it. As a record of your
          consent, we also keep your browser's user agent and the page you signed up on.
        </p>
        <p>We never store your IP address.</p>
      </>
    ),
  },
  {
    title: "What we use it for",
    body: (
      <p>
        We send one email to confirm your address. After you confirm, we write when Slype Cloud
        opens to more people. You gave consent when you confirmed, and you can take it back at any
        time. We don't sell your address or use it for ads.
      </p>
    ),
  },
  {
    title: "Chute",
    body: (
      <p>
        Chute is the email service that keeps the waitlist and sends its emails. We host it
        ourselves on a Hetzner server in the EU, and it sends email through Amazon SES in Frankfurt.
        Chute records whether each email was delivered, and whether you unsubscribed.
      </p>
    ),
  },
  {
    title: "Cloudflare Turnstile",
    body: (
      <>
        <p>
          Turnstile checks that a person, not a script, sends the form. It runs only when you press
          the button. Your browser then sends Cloudflare signals such as your IP address and browser
          details, as the{" "}
          <a href={TURNSTILE_PRIVACY_URL} className={linkClass}>
            Turnstile privacy addendum
          </a>{" "}
          describes. Cloudflare also serves this site.
        </p>
        <p>Our server sends Cloudflare only the check's result to verify it, never your IP.</p>
      </>
    ),
  },
  {
    title: "How long we keep it",
    body: (
      <p>
        Until you unsubscribe, or until 12 months after Slype Cloud opens to everyone, whichever
        comes first. An address that is never confirmed is deleted after 30 days.
      </p>
    ),
  },
  {
    title: "How to leave the waitlist",
    body: (
      <>
        <p>
          Every email has an unsubscribe link, and one click takes you off the list. To delete your
          address and its consent record, write to {contact}.
        </p>
        <p>
          You can also ask for a copy of your data or a correction. If you think we handle it
          wrongly, you can complain to your data protection authority.
        </p>
      </>
    ),
  },
]

export function WaitlistPrivacyPage() {
  return (
    <article className="site-container py-16 md:py-24">
      <div className="max-w-180">
        <h1 className="font-display text-site-heading-mobile text-balance text-ink md:text-site-heading">
          Waitlist privacy
        </h1>
        <p className="mt-4 text-site-lead-section text-ink-secondary">
          What happens to the email address you give in the Slype Cloud waitlist form.
        </p>
        <p className="mt-2 text-site-small text-ink-muted">Updated {UPDATED}</p>

        <div className="mt-12 flex flex-col gap-10">
          {SECTIONS.map(({ title, body }) => (
            <section key={title}>
              <h2 className="font-display text-site-title text-ink">{title}</h2>
              <div className="mt-2 flex flex-col gap-3 text-site-prose text-ink-secondary">
                {body}
              </div>
            </section>
          ))}
        </div>
      </div>
    </article>
  )
}
