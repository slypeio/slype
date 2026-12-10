import type { UseQueryResult } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { Card, CardPanel } from "@underpin/ui/card"
import { EmptyState } from "@underpin/ui/empty-state"
import { ErrorState } from "@underpin/ui/error-state"
import { FileIcon } from "@underpin/ui/icons"
import { Page } from "@underpin/ui/page"
import { PerformanceCard } from "@underpin/ui/performance-card"
import { RangePicker } from "@underpin/ui/range-picker"
import { SectionHeader } from "@underpin/ui/section-header"
import { Skeleton } from "@underpin/ui/skeleton"
import { Trend } from "@underpin/ui/trend"
import { cn } from "@underpin/ui/variants"
import type { ReactNode } from "react"
import { ChartIcon } from "~/components/icons"
import { StatsBreakdowns, StatsBreakdownsSkeleton } from "~/components/stats/stats-breakdowns"
import { DISPLAY_LOCALE } from "~/lib/dates"
import { isRecordMissing } from "~/lib/errors"
import {
  DEFAULT_RANGE_DAYS,
  findClicksChange,
  findEmptyChart,
  formatChartDay,
  formatCompactCount,
  formatExactCount,
  formatTooltipDay,
  getChartLabel,
  getChartNote,
  getChartPoints,
  getLifetimeHint,
  type Stats,
  STATS_RANGES,
  type StatsSearch,
} from "~/lib/stats"

// Two lines on a phone, whichever note it holds, so the longer note never moves the page.
const NOTE_CLASSES = "px-4 py-3 text-ink-muted text-xs/5 max-sm:min-h-16 md:px-5"

// A figure that failed to load reads as the empty-value glyph, beside the error in the chart's place.
const MISSING_FIGURE = "\u2014"

function HintSkeleton() {
  return (
    <Skeleton
      render={<span />}
      className="inline-block h-3.5 w-[6em] translate-y-0.5 bg-fill-strong align-top"
    />
  )
}

interface StatsSummaryProps {
  query: UseQueryResult<Stats>
  days: number
}

/** The clicks figure and its chart beside the lifetime total, in every state of the query. */
function StatsSummary({ query, days }: StatsSummaryProps) {
  const stats = query.data
  const emptyChart = stats && findEmptyChart(stats, stats.timeline.length)
  const change = stats && findClicksChange(stats)
  const missing = query.isError ? MISSING_FIGURE : 0

  return (
    <PerformanceCard
      isLoading={query.isPending}
      isPlaceholder={query.isPlaceholderData}
      error={
        !stats &&
        query.isError && (
          <ErrorState title="Stats failed to load" onRetry={() => void query.refetch()} />
        )
      }
      empty={
        emptyChart && (
          <EmptyState icon={<ChartIcon />} className="h-64 justify-center" {...emptyChart} />
        )
      }
      series={[
        {
          id: "clicks",
          label: "Clicks",
          value: stats?.clicks ?? missing,
          format: formatExactCount,
          hint: `Last ${stats?.timeline.length ?? days} days`,
          trend: change !== undefined && <Trend change={change} locale={DISPLAY_LOCALE} />,
          // A range with no clicks draws no chart, so the card shows `empty` in its place.
          chart:
            stats && !emptyChart
              ? {
                  data: getChartPoints(stats),
                  label: "Clicks",
                  "aria-label": getChartLabel(stats),
                  formatTick: formatCompactCount,
                  formatValue: formatExactCount,
                  formatDate: formatChartDay,
                  formatTooltipDate: formatTooltipDay,
                }
              : undefined,
        },
        {
          id: "lifetime",
          label: "Lifetime clicks",
          value: stats?.lifetimeClicks ?? missing,
          format: formatExactCount,
          hint: stats ? getLifetimeHint(stats) : query.isPending && <HintSkeleton />,
        },
      ]}
    >
      {stats ? (
        <CardPanel size="none" className={NOTE_CLASSES}>
          {getChartNote(stats)}
        </CardPanel>
      ) : (
        query.isPending && (
          <CardPanel size="none" className={NOTE_CLASSES}>
            <Skeleton render={<span />} className="inline-block h-3 w-52 align-middle" />
          </CardPanel>
        )
      )}
    </PerformanceCard>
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
  /** The `BackLink` over the title, to the page this one sits under. */
  back?: ReactNode
  /** The page's actions menu once its data arrives, at the end of the title's line. */
  actions?: (stats: Data) => ReactNode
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
  back,
  actions,
  subject = "page",
  showLinks = true,
}: StatsViewProps<Data>) {
  const navigate = useNavigate()
  const stats = query.data
  const days = search.days ?? DEFAULT_RANGE_DAYS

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
              Back to analytics
            </Button>
          }
        />
      </Card>
    )
  }

  return (
    <Page>
      {/* A wrapping column sizes its line to the title block, so a long URL would widen the page. */}
      <SectionHeader
        size="page"
        wrap={false}
        back={back}
        title={renderTitle()}
        description={description?.(stats)}
        actions={stats && actions?.(stats)}
      />

      {/* The range sits in the toolbar under the header. On a phone it fills the row. */}
      <div className="flex justify-end">
        <RangePicker
          value={days}
          presets={[STATS_RANGES]}
          className="max-sm:grow"
          onChange={days => {
            void navigate({
              to: ".",
              search: days === DEFAULT_RANGE_DAYS ? {} : { days },
              replace: true,
            })
          }}
        />
      </div>

      <StatsSummary query={query} days={days} />

      {query.isPending && <StatsBreakdownsSkeleton showLinks={showLinks} />}

      {stats && stats.clicks > 0 && (
        // The previous range stays on screen while the next one loads, so it reads as out of date.
        <div
          aria-busy={query.isPlaceholderData}
          className={cn(
            "transition-opacity duration-150 ease-out motion-reduce:transition-none",
            query.isPlaceholderData && "opacity-50",
          )}
        >
          <StatsBreakdowns stats={stats} search={search} showLinks={showLinks} />
        </div>
      )}
    </Page>
  )
}
