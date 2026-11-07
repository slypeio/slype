import { Button } from "@dirstack/ui/button"
import { Card, CardPanel } from "@dirstack/ui/card"
import { EmptyState } from "@dirstack/ui/empty-state"
import { Page } from "@dirstack/ui/page"
import { SectionHeader } from "@dirstack/ui/section-header"
import { Skeleton } from "@dirstack/ui/skeleton"
import { StatStrip, StatStripItem } from "@dirstack/ui/stat-strip"
import { cn } from "@dirstack/ui/variants"
import { ViewPicker } from "@dirstack/ui/view-picker"
import type { UseQueryResult } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import type { ReactNode } from "react"
import { AlertIcon, ChartIcon, FileIcon, RefreshIcon } from "~/web/components/icons"
import { StatsBreakdowns, StatsBreakdownsSkeleton } from "~/web/components/stats/stats-breakdowns"
import { ChartSkeleton, TimeSeriesChart } from "~/web/components/stats/time-series-chart"
import { isRecordMissing } from "~/web/lib/errors"
import {
  DEFAULT_RANGE_DAYS,
  formatChartDay,
  formatCompactCount,
  formatCount,
  formatTooltipDay,
  getChartLabel,
  getChartNote,
  getChartPoints,
  findEmptyChart,
  getLifetimeHint,
  type Stats,
  STATS_RANGES,
  type StatsSearch,
} from "~/web/lib/stats"

const CHART_COLOR = "var(--color-chart-1)"

// Two lines on a phone, whichever note it holds, so the longer note never moves the page.
const NOTE_CLASSES = "px-4 py-3 text-ink-muted text-xs/5 max-sm:min-h-16 md:px-5"

interface StatsSummaryProps {
  stats: Stats
}

function StatsSummary({ stats }: StatsSummaryProps) {
  const emptyChart = findEmptyChart(stats, stats.timeline.length)

  return (
    <Card>
      <StatStrip variant="track">
        <StatStripItem
          label="Clicks"
          value={stats.clicks}
          format={formatCount}
          hint={`Last ${stats.timeline.length} days, UTC`}
        />
        <StatStripItem
          label="Lifetime clicks"
          value={stats.lifetimeClicks}
          format={formatCount}
          hint={getLifetimeHint(stats)}
        />
      </StatStrip>

      <CardPanel>
        {emptyChart ? (
          <EmptyState icon={<ChartIcon />} {...emptyChart} />
        ) : (
          // The chart reuses `label` as its tooltip row, so the longer name sits on a figure around it.
          <figure aria-label={getChartLabel(stats)}>
            <TimeSeriesChart
              data={getChartPoints(stats.timeline)}
              label="Clicks"
              shape="bar"
              barColor={CHART_COLOR}
              formatTick={formatCompactCount}
              formatValue={formatCount}
              formatDate={formatChartDay}
              formatTooltipDate={formatTooltipDay}
            />
          </figure>
        )}
      </CardPanel>

      <CardPanel size="none" className={NOTE_CLASSES}>
        {getChartNote(stats)}
      </CardPanel>
    </Card>
  )
}

/** A figure's place, sized in `em` so it fills the value's line without stretching it. */
function FigureSkeleton() {
  return (
    <Skeleton
      render={<span />}
      className="inline-block h-[1em] w-[3.5em] bg-fill-strong align-middle"
    />
  )
}

function HintSkeleton() {
  return (
    <Skeleton
      render={<span />}
      className="inline-block h-3.5 w-[6em] translate-y-0.5 bg-fill-strong align-top"
    />
  )
}

interface StatsSkeletonProps {
  days: number
  showLinks: boolean
}

/** The loaded page with its figures blanked: the same strip, chart, note and breakdown cards. */
function StatsSkeleton({ days, showLinks }: StatsSkeletonProps) {
  return (
    <div aria-busy aria-label="Loading stats" className="flex flex-col gap-5">
      <Card>
        <StatStrip variant="track">
          <StatStripItem
            label="Clicks"
            value={<FigureSkeleton />}
            hint={`Last ${days} days, UTC`}
          />
          <StatStripItem
            label="Lifetime clicks"
            value={<FigureSkeleton />}
            hint={<HintSkeleton />}
          />
        </StatStrip>

        <CardPanel>
          <ChartSkeleton />
        </CardPanel>

        <CardPanel size="none" className={NOTE_CLASSES}>
          <Skeleton render={<span />} className="inline-block h-3 w-52 align-middle" />
        </CardPanel>
      </Card>

      <StatsBreakdownsSkeleton showLinks={showLinks} />
    </div>
  )
}

interface StatsViewProps<Data extends Stats> {
  query: UseQueryResult<Data>
  search: StatsSearch
  /** The page's name once its data arrives. Without one, `fallbackTitle` stands throughout. */
  title?: (stats: Data) => ReactNode
  /** The name of a page with no data to name it from, such as after a failed load. */
  fallbackTitle: string
  description?: (stats?: Data) => ReactNode
  breadcrumbs?: (stats?: Data) => ReactNode
  /** What the page reports on, for the message when it does not exist. */
  subject?: string
  showLinks?: boolean
}

/** The stats of one link, domain or workspace: the range picker, totals, chart and breakdowns. */
export function StatsView<Data extends Stats>({
  query,
  search,
  title,
  fallbackTitle,
  description,
  breadcrumbs,
  subject = "page",
  showLinks = true,
}: StatsViewProps<Data>) {
  const navigate = useNavigate()
  const stats = query.data

  function renderTitle() {
    if (title && stats) {
      return title(stats)
    }

    return title && query.isPending ? <Skeleton className="h-7 w-56" /> : fallbackTitle
  }

  if (query.isError && isRecordMissing(query.error)) {
    return (
      <Card>
        <EmptyState
          icon={<FileIcon />}
          title={`This ${subject} does not exist`}
          description="It may have been deleted, or it may belong to another workspace."
          action={
            <Button variant="secondary" render={<Link to="/stats" />}>
              Back to stats
            </Button>
          }
        />
      </Card>
    )
  }

  return (
    <Page>
      {breadcrumbs?.(stats)}

      {/* A wrapping column sizes its line to the title block, so a long URL would widen the page. */}
      <SectionHeader
        wrap={false}
        title={renderTitle()}
        description={description?.(stats)}
        actions={
          <ViewPicker
            aria-label="Date range"
            value={String(search.days ?? DEFAULT_RANGE_DAYS)}
            defaultValue={String(DEFAULT_RANGE_DAYS)}
            options={STATS_RANGES}
            onChange={days => {
              void navigate({
                to: ".",
                search: days ? { days: Number(days) } : {},
                replace: true,
              })
            }}
          />
        }
      />

      {query.isError && !stats && (
        <Card>
          <EmptyState
            icon={<AlertIcon />}
            title="Stats failed to load"
            description="Try again, or reload the page."
            action={
              <Button
                variant="secondary"
                prefix={<RefreshIcon />}
                onClick={() => void query.refetch()}
              >
                Try again
              </Button>
            }
          />
        </Card>
      )}

      {query.isPending && (
        <StatsSkeleton days={search.days ?? DEFAULT_RANGE_DAYS} showLinks={showLinks} />
      )}

      {stats && (
        // The previous range stays on screen while the next one loads, so it reads as out of date.
        <div
          aria-busy={query.isPlaceholderData}
          className={cn(
            "flex flex-col gap-5 transition-opacity duration-150 ease-out motion-reduce:transition-none",
            query.isPlaceholderData && "opacity-50",
          )}
        >
          <StatsSummary stats={stats} />

          {stats.clicks > 0 && (
            <StatsBreakdowns stats={stats} search={search} showLinks={showLinks} />
          )}
        </div>
      )}
    </Page>
  )
}
