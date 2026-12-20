import type { IconComponent } from "@underpin/ui/icon"
import { CheckCircleIcon } from "@underpin/ui/icons"
import type { ReactNode } from "react"
import { ChartIcon, CodeIcon, GlobeIcon, LinkIcon, McpIcon } from "~/components/icons"
import { SectionHeader } from "~/components/section-header"
import { SECTION_IDS } from "~/lib/links"
import { cn } from "~/lib/variants"

// The made-up workspace the screenshots show, so the cards and the hero tell one story.
const DOMAINS = ["fwly.link", "go.ferrowly.com", "get.ferrowly.com"]

const LINKS = [
  { short: "fwly.link/launch", destination: "ferrowly.com/blog/2-0", tag: "Launch" },
  { short: "go.ferrowly.com/docs", destination: "docs.ferrowly.com", tag: "Docs" },
  { short: "get.ferrowly.com/ios", destination: "apps.apple.com/app/ferrowly", tag: "App" },
]

const REFERRERS = [
  { name: "news.ycombinator.com", share: 100 },
  { name: "x.com", share: 72 },
  { name: "github.com", share: 51 },
  { name: "Direct", share: 34 },
]

const AGENT_TOOLS = ["links_read", "stats_read"]

const API_SAMPLE = `curl https://app.slype.io/api/v1/workspaces/$WORKSPACE_ID/links \\
  -H "Authorization: Bearer $SLYPE_API_KEY" \\
  --json '{"domainId": "dom_...", "slug": "launch",
           "destination": "https://ferrowly.com/blog/2-0"}'`

function DomainsMock() {
  return (
    <ul className="divide-y rounded-lg border bg-surface text-sm">
      {DOMAINS.map(domain => (
        <li key={domain} className="flex items-center gap-2.5 px-3 py-2.5">
          <GlobeIcon className="size-4 text-ink-muted" />
          <span className="truncate text-ink">{domain}</span>
          <span className="ml-auto flex shrink-0 items-center gap-1 rounded-sm bg-success-subtle px-1.5 py-0.5 text-xs font-medium text-success-ink">
            <CheckCircleIcon className="size-3" />
            Verified
          </span>
        </li>
      ))}
    </ul>
  )
}

function LinksMock() {
  return (
    <ul className="divide-y rounded-lg border bg-surface text-sm">
      {LINKS.map(link => (
        <li key={link.short} className="flex items-center gap-3 px-3 py-2.5">
          <div className="min-w-0">
            <p className="truncate font-medium text-ink">{link.short}</p>
            <p className="truncate text-xs text-ink-muted">{link.destination}</p>
          </div>
          <span className="ml-auto shrink-0 rounded-sm bg-fill-subtle px-1.5 py-0.5 text-xs text-ink-secondary">
            {link.tag}
          </span>
        </li>
      ))}
    </ul>
  )
}

function ReferrersMock() {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border bg-surface p-3 text-sm">
      <p className="mb-1 text-xs font-medium text-ink-muted">Top referrers</p>
      {REFERRERS.map(referrer => (
        <div key={referrer.name} className="relative flex h-7 items-center px-2">
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 rounded-sm bg-brand-subtle"
            style={{ width: `${referrer.share}%` }}
          />
          <span className="relative truncate text-ink">{referrer.name}</span>
        </div>
      ))}
    </div>
  )
}

function AgentMock() {
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-surface p-3 text-sm">
      <p className="max-w-4/5 self-end rounded-lg bg-fill-subtle px-2.5 py-1.5 text-ink">
        Which links got the most clicks last week?
      </p>
      <div className="flex flex-wrap gap-1.5">
        {AGENT_TOOLS.map(tool => (
          <span
            key={tool}
            className="flex items-center gap-1 rounded-sm border px-1.5 py-0.5 font-mono text-xs text-ink-muted"
          >
            <McpIcon className="size-3" />
            {tool}
          </span>
        ))}
      </div>
      <p className="text-ink-secondary">
        fwly.link/launch led with 1,284 clicks. go.ferrowly.com/docs came second with 391.
      </p>
    </div>
  )
}

function ApiMock() {
  return (
    <pre className="overflow-x-auto rounded-lg border bg-surface p-3 font-mono text-2xs/4.5 text-ink-secondary">
      {API_SAMPLE}
    </pre>
  )
}

interface Feature {
  title: string
  body: string
  icon: IconComponent
  visual: ReactNode
  /** Spans both columns, with the visual beside the text. */
  wide?: boolean
}

const FEATURES: Feature[] = [
  {
    title: "Your own domains",
    body: "Connect many domains to one workspace, each with its own root and 404 URLs. A TXT record proves you own one, and Caddy issues its certificate.",
    icon: GlobeIcon,
    visual: <DomainsMock />,
  },
  {
    title: "Links you can find again",
    body: "Tags, notes, search and filters. Change a destination and the next click goes there.",
    icon: LinkIcon,
    visual: <LinksMock />,
  },
  {
    title: "Clicks that mean something",
    body: "Country, device, browser and referrer for every link, with bots left out.",
    icon: ChartIcon,
    visual: <ReferrersMock />,
  },
  {
    title: "Teams and an API",
    body: "Owners, admins and members, with invite links that need no email provider. Each API key gets read or write access per workspace.",
    icon: CodeIcon,
    visual: <ApiMock />,
  },
  {
    title: "An MCP server for your agent",
    body: "Add your dashboard's /mcp address to Claude Code or another MCP client and sign in once. Pick the workspaces it can see, then ask it to create links, find them and compare clicks.",
    icon: McpIcon,
    visual: <AgentMock />,
    wide: true,
  },
]

export function FeaturesSection() {
  return (
    <section id={SECTION_IDS.features} className="scroll-mt-16 bg-surface py-16 md:py-24">
      <div className="site-container">
        <SectionHeader
          eyebrow="Features"
          title="Everything a short link needs."
          subtitle="Nothing held back for the cloud."
        />
        <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2">
          {FEATURES.map(({ title, body, icon: Icon, visual, wide }) => (
            <article
              key={title}
              className={cn(
                "flex min-w-0 flex-col gap-5 rounded-2xl border bg-canvas p-5 md:p-6",
                wide && "md:col-span-2 md:grid md:grid-cols-2 md:items-center md:gap-x-10",
              )}
            >
              <div>
                <Icon className="size-5 text-brand-ink" />
                <h3 className="mt-4 font-display text-site-title text-ink">{title}</h3>
                <p className="mt-1.5 text-site-body-card text-ink-secondary">{body}</p>
              </div>
              <div aria-hidden="true" className="select-none">
                {visual}
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}
