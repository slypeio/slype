import { Skeleton } from "@dirstack/ui/skeleton"
import type { TimeSeriesChartProps } from "@dirstack/ui/time-series-chart"
import { lazy, Suspense } from "react"

/** Starts loading the chart library, so a route can have it ready before its page renders. */
export function loadChart() {
  return import("@dirstack/ui/time-series-chart")
}

const LazyTimeSeriesChart = lazy(async () => {
  const { TimeSeriesChart } = await loadChart()

  return { default: TimeSeriesChart }
})

export function ChartSkeleton() {
  return <Skeleton className="h-64 w-full" />
}

/** The chart library is large, so it loads apart from the dashboard and only on stats pages. */
export function TimeSeriesChart(props: TimeSeriesChartProps) {
  return (
    <Suspense fallback={<ChartSkeleton />}>
      <LazyTimeSeriesChart {...props} />
    </Suspense>
  )
}
