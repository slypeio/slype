import { Link } from "@tanstack/react-router"
import { BrowserIcon, DeviceIcon, Flag } from "@underpin/analytics-react"
import { BarList, rowSpanClasses } from "@underpin/ui/bar-list"
import { BreakdownCard } from "@underpin/ui/breakdown-card"
import { Favicon } from "@underpin/ui/favicon"
import { TextLink } from "@underpin/ui/text-link"
import { cn } from "@underpin/ui/variants"
import type { ReactNode } from "react"
import { GlobeIcon, LinkIcon } from "~/components/icons"
import { findDestinationHostname, getFaviconUrl } from "~/lib/favicons"
import { getLinkLabel } from "~/lib/links"
import {
  formatExactCount,
  formatShare,
  getBrowserName,
  getCountryName,
  getDeviceName,
  getReferrerName,
  type Stats,
  type StatsSearch,
} from "~/lib/stats"

// Each card keeps the height of its skeleton, so a short list lands without moving the cards below
// it. The two-column grid is the only place a card has a neighbour to stay level with.
const LONG_LIST = { rows: 10, className: "lg:min-h-90" }
const SHORT_LIST = { rows: 5, className: "lg:min-h-47.5" }
const DEVICE_LIST = { rows: 3, className: SHORT_LIST.className }

// The bar deepens and the text lifts, so the row answers the pointer with nothing painted over it.
// A press does the same and sinks the bar, which is the feedback on touch.
const LINKED_ROW_CLASSES =
  "hover:text-ink hover:[&_[data-bar]]:bg-fill-strong hover:[&_td]:text-ink active:text-ink active:[&_[data-bar]]:bg-fill-strong active:[&_[data-bar]]:shadow-well active:[&_td]:text-ink"

interface BreakdownRow {
  key: string
  label: string
  clicks: number
  icon: ReactNode
  overlay?: ReactNode
}

interface BreakdownFrameProps {
  title: string
  footer?: ReactNode
  className?: string
  bodyClassName?: string
  children: ReactNode
}

function BreakdownFrame({
  title,
  footer,
  className,
  bodyClassName,
  children,
}: BreakdownFrameProps) {
  return (
    <BreakdownCard title={title} footer={footer} className={className}>
      <div className={cn("flex-1", bodyClassName)}>
        <BarList>
          <BarList.Header secondary="Share" value="Clicks" />
          {children}
        </BarList>
      </div>
    </BreakdownCard>
  )
}

interface BreakdownProps extends Omit<BreakdownFrameProps, "children"> {
  rows: BreakdownRow[]
  total: number
}

function Breakdown({ rows, total, ...frame }: BreakdownProps) {
  const max = Math.max(...rows.map(row => row.clicks))

  return (
    <BreakdownFrame {...frame}>
      <BarList.Body>
        {rows.map(row => (
          <BarList.Row
            key={row.key}
            label={row.label}
            icon={row.icon}
            value={row.clicks}
            max={max}
            format={formatExactCount}
            secondaryValue={formatShare(row.clicks, total)}
            overlay={row.overlay}
            className={cn(row.overlay && LINKED_ROW_CLASSES)}
          />
        ))}
      </BarList.Body>
    </BreakdownFrame>
  )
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

function getReferrerIcon(referrer: string | null) {
  return referrer ? (
    <Favicon src={getFaviconUrl(referrer)} name={referrer} />
  ) : (
    <LinkIcon className="size-4 text-ink-muted" />
  )
}

function getLinkRow(link: Stats["links"][number], search: StatsSearch): BreakdownRow {
  const label = getLinkLabel(link)
  const hostname = findDestinationHostname(link.destination)

  return {
    key: link.id,
    label,
    clicks: link.clicks,
    icon: hostname ? (
      <Favicon src={getFaviconUrl(hostname)} name={hostname} />
    ) : (
      <LinkIcon className="size-4" />
    ),
    overlay: (
      <Link
        to="/links/$linkId"
        params={{ linkId: link.id }}
        search={search}
        aria-label={`Stats for ${label}`}
        // Transparent, and above the figure cells, which are positioned and come after it.
        className={cn(rowSpanClasses, "z-1 rounded-md")}
      />
    ),
  }
}

interface StatsBreakdownsProps {
  stats: Stats
  search: StatsSearch
  /** A link's own page has no use for a list of top links. */
  showLinks: boolean
}

export function StatsBreakdowns({ stats, search, showLinks }: StatsBreakdownsProps) {
  const links = stats.links.map(link => getLinkRow(link, search))
  const total = stats.clicks

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {showLinks && links.length > 0 && (
        <Breakdown title="Top links" rows={links} total={total} className="lg:col-span-2" />
      )}

      <Breakdown
        title="Countries"
        rows={stats.countries.map(({ value, clicks }) => ({
          key: value ?? "none",
          label: getCountryName(value),
          clicks,
          icon: (
            <Flag
              code={value}
              className="rounded-xs outline outline-ink/10 -outline-offset-1"
              fallback={<GlobeIcon className="size-4 text-ink-muted" />}
            />
          ),
        }))}
        total={total}
        footer={<CountryCredit />}
        bodyClassName={LONG_LIST.className}
      />

      <Breakdown
        title="Referrers"
        rows={stats.referrers.map(({ value, clicks }) => ({
          key: value ?? "none",
          label: getReferrerName(value),
          clicks,
          icon: getReferrerIcon(value),
        }))}
        total={total}
        bodyClassName={LONG_LIST.className}
      />

      <Breakdown
        title="Devices"
        rows={stats.devices.map(({ value, clicks }) => ({
          key: value ?? "none",
          label: getDeviceName(value),
          clicks,
          icon: <DeviceIcon type={value} className="text-ink-muted" />,
        }))}
        total={total}
        bodyClassName={SHORT_LIST.className}
      />

      <Breakdown
        title="Browsers"
        rows={stats.browsers.map(({ value, clicks }) => ({
          key: value ?? "none",
          label: getBrowserName(value),
          clicks,
          icon: <BrowserIcon name={value} className="text-ink-muted" />,
        }))}
        total={total}
        bodyClassName={SHORT_LIST.className}
      />
    </div>
  )
}

interface BreakdownSkeletonProps extends Omit<BreakdownFrameProps, "children" | "bodyClassName"> {
  list: typeof LONG_LIST
  levelled?: boolean
}

function BreakdownSkeleton({ list, levelled = true, ...frame }: BreakdownSkeletonProps) {
  return (
    <BreakdownFrame {...frame} bodyClassName={levelled ? list.className : undefined}>
      <BarList.Skeleton rows={list.rows} columns={3} />
    </BreakdownFrame>
  )
}

interface StatsBreakdownsSkeletonProps {
  showLinks: boolean
}

/** The same cards in the same grid, so the page below the chart holds still when data lands. */
export function StatsBreakdownsSkeleton({ showLinks }: StatsBreakdownsSkeletonProps) {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {showLinks && (
        <BreakdownSkeleton
          title="Top links"
          list={LONG_LIST}
          levelled={false}
          className="lg:col-span-2"
        />
      )}
      <BreakdownSkeleton title="Countries" list={LONG_LIST} footer={<CountryCredit />} />
      <BreakdownSkeleton title="Referrers" list={LONG_LIST} />
      <BreakdownSkeleton title="Devices" list={DEVICE_LIST} />
      <BreakdownSkeleton title="Browsers" list={SHORT_LIST} />
    </div>
  )
}
