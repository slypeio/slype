import { BarList, rowSpanClasses } from "@dirstack/ui/bar-list"
import { BreakdownCard } from "@dirstack/ui/breakdown-card"
import { TextLink } from "@dirstack/ui/text-link"
import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"
import {
  formatCount,
  getBrowserName,
  getCountryName,
  getDeviceName,
  getReferrerName,
  type Stats,
  type StatsSearch,
} from "~/web/lib/stats"

interface BreakdownRow {
  key: string
  label: string
  clicks: number
  overlay?: ReactNode
}

interface BreakdownProps {
  title: string
  rows: BreakdownRow[]
  footer?: ReactNode
  className?: string
}

function Breakdown({ title, rows, footer, className }: BreakdownProps) {
  const max = Math.max(...rows.map(row => row.clicks))

  return (
    <BreakdownCard title={title} footer={footer} className={className}>
      <BarList>
        <BarList.Header value="Clicks" />
        <BarList.Body>
          {rows.map(row => (
            <BarList.Row
              key={row.key}
              label={row.label}
              value={row.clicks}
              max={max}
              format={formatCount}
              overlay={row.overlay}
            />
          ))}
        </BarList.Body>
      </BarList>
    </BreakdownCard>
  )
}

function getRows(rows: Stats["countries"], getName: (value: string | null) => string) {
  return rows.map(row => ({
    key: row.value ?? "none",
    label: getName(row.value),
    clicks: row.clicks,
  }))
}

/** The credit that the CC BY 4.0 license of the country database asks for. */
function CountryCredit() {
  return (
    <span className="text-ink-muted">
      IP geolocation by{" "}
      <TextLink href="https://db-ip.com" target="_blank" rel="noreferrer" tone="muted">
        DB-IP
      </TextLink>
      , licensed under{" "}
      <TextLink
        href="https://creativecommons.org/licenses/by/4.0/"
        target="_blank"
        rel="noreferrer"
        tone="muted"
      >
        CC BY 4.0
      </TextLink>
    </span>
  )
}

interface StatsBreakdownsProps {
  stats: Stats
  search: StatsSearch
  /** A link's own page has no use for a list of top links. */
  showLinks: boolean
}

export function StatsBreakdowns({ stats, search, showLinks }: StatsBreakdownsProps) {
  const links = stats.links.map(link => {
    const label = `${link.hostname}/${link.slug}`

    return {
      key: link.id,
      label,
      clicks: link.clicks,
      overlay: (
        <Link
          to="/links/$linkId/stats"
          params={{ linkId: link.id }}
          search={search}
          aria-label={`Stats for ${label}`}
          className={`${rowSpanClasses} z-1 rounded-md hover:bg-fill-subtle`}
        />
      ),
    }
  })

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {showLinks && links.length > 0 && (
        <Breakdown title="Top links" rows={links} className="lg:col-span-2" />
      )}
      <Breakdown
        title="Countries"
        rows={getRows(stats.countries, getCountryName)}
        footer={<CountryCredit />}
      />
      <Breakdown title="Referrers" rows={getRows(stats.referrers, getReferrerName)} />
      <Breakdown title="Devices" rows={getRows(stats.devices, getDeviceName)} />
      <Breakdown title="Browsers" rows={getRows(stats.browsers, getBrowserName)} />
    </div>
  )
}
