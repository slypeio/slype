import type { ReactNode } from "react"
import { ButtonLink } from "~/components/button-link"
import { CopyButton } from "~/components/copy-button"
import { SectionHeader } from "~/components/section-header"
import { SECTION_IDS, SELF_HOSTING_URL } from "~/lib/links"

// The Compose file from the README's quickstart. Keep the two the same.
const COMPOSE_FILE = `services:
  slype:
    image: ghcr.io/slypeio/slype:latest
    restart: unless-stopped
    depends_on:
      postgres:
        condition: service_healthy
    environment:
      DATABASE_URL: postgresql://slype:change-me@postgres:5432/slype
      BETTER_AUTH_SECRET: replace-with-openssl-rand-base64-32
      BETTER_AUTH_URL: http://localhost:6771
    stop_grace_period: 5m
    ports:
      - "127.0.0.1:6771:6771"

  postgres:
    image: postgres:18-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: slype
      POSTGRES_PASSWORD: change-me
      POSTGRES_DB: slype
    volumes:
      - postgres_data:/var/lib/postgresql
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U slype"]
      interval: 5s
      timeout: 5s
      retries: 10

volumes:
  postgres_data:
`

interface InlineCodeProps {
  children: ReactNode
}

function InlineCode({ children }: InlineCodeProps) {
  return <code className="font-mono text-[0.9em]">{children}</code>
}

const STEPS = [
  <>
    Save the file as <InlineCode>compose.yaml</InlineCode>.
  </>,
  <>
    Run <InlineCode>docker compose up -d</InlineCode>.
  </>,
  <>
    Open <InlineCode>localhost:6771</InlineCode> and sign up to create the first account.
  </>,
  <>
    Moving to a server? The <InlineCode>deploy</InlineCode> folder adds Caddy, which issues the
    certificates for the dashboard and every custom domain.
  </>,
]

export function SelfHostSection() {
  return (
    <section id={SECTION_IDS.selfHost} className="scroll-mt-16 bg-surface py-16 md:py-24">
      <div className="site-container grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-14">
        <div className="flex flex-col items-start">
          <SectionHeader
            eyebrow="Self-hosting"
            title="One container and Postgres."
            subtitle="Running in a few minutes."
          />
          <ol className="mt-8 flex flex-col gap-4 text-site-body text-ink-secondary">
            {STEPS.map((step, index) => (
              <li key={index} className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full border bg-canvas text-site-caption-strong text-ink">
                  {index + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
          <ButtonLink href={SELF_HOSTING_URL} className="mt-8">
            Read the self-hosting guide
          </ButtonLink>
        </div>

        <figure className="min-w-0 overflow-hidden rounded-xl border bg-canvas">
          <figcaption className="flex items-center justify-between border-b py-1.5 pr-1.5 pl-4 font-mono text-site-caption text-ink-muted">
            compose.yaml
            <CopyButton value={COMPOSE_FILE} />
          </figcaption>
          <pre
            // A block that scrolls sideways takes focus, so a keyboard can scroll it too.
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="overflow-x-auto p-4 font-mono text-site-code text-ink"
          >
            {COMPOSE_FILE}
          </pre>
        </figure>
      </div>
    </section>
  )
}
