import { Card } from "@dirstack/ui/card"
import { Skeleton } from "@dirstack/ui/skeleton"
import { cn } from "@dirstack/ui/variants"
import type { ComponentProps, ReactNode } from "react"

/** The frame every list row shares: one 48px line of a tile, text and what acts on the row. */
export const listRowClasses = "flex min-h-12 items-center gap-3 px-4 py-2 md:px-5"

export const listRowHoverClasses =
  "transition-colors duration-150 ease-out-expo hover:bg-fill-subtle"

/** A quiet figure at a row's end that leads somewhere, with room for a finger around it. */
export const rowLinkClasses =
  "shrink-0 text-ink-muted text-xs tabular-nums hover:text-ink hover:underline pointer-coarse:-my-3 pointer-coarse:py-3"

/** The square at a row's start, for a row with no picture of its own. */
export function ListTile({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-md bg-fill text-ink-muted outline outline-ink/10 -outline-offset-1 [&_svg]:size-4",
        className,
      )}
      {...props}
    />
  )
}

interface ListRowTextProps {
  title: ReactNode
  detail?: ReactNode
  className?: string
}

/** What a row is, then the quiet facts about it on the same line. A phone stacks the two. */
export function ListRowText({ title, detail, className }: ListRowTextProps) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 items-baseline gap-2 max-sm:flex-col max-sm:gap-0",
        className,
      )}
    >
      <span className="max-w-full shrink-0 truncate font-medium text-copy text-ink">{title}</span>
      {detail && (
        <span className="max-w-full min-w-0 truncate text-ink-muted text-xs">{detail}</span>
      )}
    </div>
  )
}

interface ListRowSkeletonProps {
  /** What the loaded row ends with, at its real size. */
  trailing?: ReactNode
  /** The widths of the text, which vary from row to row so the list reads as a list. */
  titleClassName?: string
  detailClassName?: string
}

/** A row while it loads, in the same frame, so the data lands without moving anything. */
export function ListRowSkeleton({
  trailing,
  titleClassName = "w-32",
  detailClassName,
}: ListRowSkeletonProps) {
  return (
    <div className={listRowClasses}>
      <Skeleton className="size-8 shrink-0" />

      <div className="flex min-w-0 flex-1 items-center gap-2 max-sm:flex-col max-sm:items-start max-sm:gap-1">
        <Skeleton className={cn("h-3.5 max-w-full", titleClassName)} />
        {detailClassName && <Skeleton className={cn("h-3 max-w-full", detailClassName)} />}
      </div>

      {trailing}
    </div>
  )
}

interface ListSkeletonProps extends Omit<ListRowSkeletonProps, "titleClassName"> {
  rows: number
  label: string
}

const TITLE_WIDTHS = ["w-32", "w-44", "w-24", "w-36"]

/** A card of loading rows. */
export function ListSkeleton({ rows, label, ...row }: ListSkeletonProps) {
  return (
    <Card divided aria-busy aria-label={label}>
      {Array.from({ length: rows }, (_, index) => (
        <ListRowSkeleton
          key={index}
          titleClassName={TITLE_WIDTHS[index % TITLE_WIDTHS.length]}
          {...row}
        />
      ))}
    </Card>
  )
}
