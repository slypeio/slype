import type { ComponentType } from "react"
import { BotIcon, FastIcon, LockIcon, RedirectIcon } from "~/components/icons"
import { SectionHeader } from "~/components/section-header"

interface Fact {
  title: string
  body: string
  /** What the rule looks like at the wire, drawn in mono at the foot of the card. */
  trace: string
  icon: ComponentType<{ className?: string }>
}

// Each fact is a rule in the repo's `AGENTS.md`, so the page stays true as the code changes.
const FACTS: Fact[] = [
  {
    title: "No raw IP addresses",
    body: "The IP gives a country, then Slype drops it.",
    trace: "ip → country → dropped",
    icon: LockIcon,
  },
  {
    title: "Bots left out",
    body: "Known bots never reach a chart.",
    trace: "Googlebot → not counted",
    icon: BotIcon,
  },
  {
    title: "302 redirects",
    body: "Browsers never cache an old destination.",
    trace: "HTTP/1.1 302 Found",
    icon: RedirectIcon,
  },
  {
    title: "Clicks after the redirect",
    body: "Counting a click never slows a visitor down.",
    trace: "redirect → then count",
    icon: FastIcon,
  },
]

export function PrivacySection() {
  return (
    <section className="py-16 md:py-24">
      <div className="site-container">
        <SectionHeader
          eyebrow="Privacy"
          title="Stats without the tracking."
          subtitle="Four rules in the code."
        />
        <ul className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FACTS.map(({ title, body, trace, icon: Icon }) => (
            <li
              key={title}
              className="flex min-w-0 flex-col rounded-2xl border bg-surface p-1.5 shadow-card"
            >
              <div className="flex flex-1 flex-col p-4">
                <span className="flex size-9 items-center justify-center rounded-lg border bg-canvas text-brand-ink">
                  <Icon className="size-4.5" />
                </span>
                <h3 className="mt-5 font-display text-base leading-snug font-semibold text-ink">
                  {title}
                </h3>
                <p className="mt-1.5 text-sm leading-6 text-pretty text-ink-secondary">{body}</p>
              </div>
              <p
                aria-hidden="true"
                className="truncate rounded-[10px] bg-fill-subtle px-4 py-2 font-mono text-xs text-ink-muted"
              >
                {trace}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
