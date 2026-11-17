import { Link } from "@tanstack/react-router"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { Card } from "@underpin/ui/card"
import { rowPressClasses } from "@underpin/ui/classes"
import { CopyButton } from "@underpin/ui/copy-button"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@underpin/ui/menu"
import { Skeleton } from "@underpin/ui/skeleton"
import { Sparkline } from "@underpin/ui/sparkline"
import { cn } from "@underpin/ui/variants"
import type { ReactNode } from "react"
import { Favicon } from "~/components/favicon"
import { HintBadge } from "~/components/hint-badge"
import {
  ArchiveIcon,
  ArrowRightIcon,
  BlockedIcon,
  ChartIcon,
  DeleteIcon,
  EditIcon,
  ExternalLinkIcon,
  LockIcon,
  MoreIcon,
  RestoreIcon,
} from "~/components/icons"
import { ListTile } from "~/components/list-row"
import { ZonedTime } from "~/components/zoned-time"
import { findDestinationHostname } from "~/lib/favicons"
import {
  DEFAULT_WIDEST_CLICKS,
  findLinkStatusNote,
  getDestinationLabel,
  getLinkLabel,
  getLinkLimits,
  getShortUrl,
  LINK_STATUSES,
  type LinkItem,
} from "~/lib/links"
import { listRowHoverClasses } from "~/lib/list-row"
import { formatCompactCount, formatCount } from "~/lib/stats"

// One line on a wider screen. A phone wraps it: the short link and menu, then where it goes. Every
// item on the line is `gap-3` from the next. The arrow and destination count as one item.
const ROW_CLASSES =
  "flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:flex-nowrap md:px-5"

// The short link covers the row, so a click anywhere opens the link's page. Its focus ring is
// drawn around the whole row, since the covering box is what a click reaches.
const ROW_LINK_CLASSES =
  "truncate font-medium text-copy outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus"

// What acts on its own sits above the covering link.
const ABOVE_ROW_LINK = "relative z-1"

// Revealed on hover and keyboard focus, and always shown to a finger, which cannot hover.
const REVEAL_CLASSES =
  "opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100 data-popup-open:opacity-100 pointer-coarse:opacity-100"

// The short link keeps its length and the destination truncates first.
const SHORT_LINK_CLASSES =
  "flex min-w-0 items-center gap-3 max-sm:grow max-sm:basis-[calc(100%-6.5rem)] sm:max-w-1/2 sm:shrink-0"

// The destination takes the line's free space and truncates against the columns after it.
const TRAIL_CLASSES =
  "flex min-w-0 flex-1 items-center gap-3 text-ink-muted text-xs max-sm:order-2 max-sm:ml-11"

const DESTINATION_CLASSES = "flex min-w-0 items-center gap-1.5"

// Right-aligned against the fixed columns after it, so the dates line up down the list. The
// minimum fits "Aug 30", and only a date with its year widens the column.
const DATE_CLASSES =
  "min-w-11 shrink-0 whitespace-nowrap text-right text-ink-muted text-xs tabular-nums max-md:hidden"

// Two tags need a wide screen, so the destination keeps its room below that.
const TAGS_CLASSES = "w-28 shrink-0 max-xl:hidden min-[1400px]:w-47"
const ONE_TAG_ONLY_CLASSES = "shrink-0 min-[1400px]:hidden"
const TWO_TAGS_ONLY_CLASSES = "shrink-0 max-[1399px]:hidden"

// The sparkline ends one gap before the column that holds the widest pill.
const FIGURES_CLASSES =
  "flex shrink-0 items-center justify-end gap-3 max-sm:order-3 md:min-w-30 xl:min-w-48"

const CLICKS_CLASSES = "h-7 shrink-0 gap-1.5 rounded-md px-2 text-xs tabular-nums [&_svg]:size-3.5"

const SPARKLINE_CLASSES = "h-5 w-16 shrink-0 max-xl:hidden"

const MENU_CLASSES = "size-7 shrink-0 pointer-coarse:size-10 max-sm:order-1"

// The button's padding around its 14px icon is taken back, so the icon itself sits one gap from
// its neighbours, on a mouse and on a finger's larger target.
const COPY_CLASSES = "-mx-1.25 pointer-coarse:-mx-3.25 pointer-coarse:-my-2 pointer-coarse:size-10"

interface LinkTagProps {
  tag: LinkItem["tags"][number]
  className?: string
}

function LinkTag({ tag, className }: LinkTagProps) {
  return (
    <li className={cn("flex min-w-0", ABOVE_ROW_LINK, className)}>
      <Badge className="max-w-20" render={<Link to="/links" search={{ tagId: tag.id }} />}>
        {/* On a child, because `text-overflow` has no effect on a flex container. */}
        <span className="truncate">{tag.name}</span>
      </Badge>
    </li>
  )
}

interface MoreTagsProps {
  count: number
  className: string
}

function MoreTags({ count, className }: MoreTagsProps) {
  if (count <= 0) {
    return
  }

  return (
    <li className={cn("flex", className)}>
      <Badge variant="outline">+{count}</Badge>
    </li>
  )
}

interface LinkTagsProps {
  tags: LinkItem["tags"]
}

/** Two tags where the row has room and one where it has less, with a count of the rest. */
function LinkTags({ tags }: LinkTagsProps) {
  const [first, second] = tags

  return (
    <ul
      aria-label="Tags"
      className={cn(TAGS_CLASSES, "flex min-w-0 items-center justify-end gap-1")}
    >
      {first && <LinkTag tag={first} />}
      {second && <LinkTag tag={second} className={TWO_TAGS_ONLY_CLASSES} />}
      <MoreTags count={tags.length - 1} className={ONE_TAG_ONLY_CLASSES} />
      <MoreTags count={tags.length - 2} className={TWO_TAGS_ONLY_CLASSES} />
    </ul>
  )
}

interface ClicksProps {
  label: string
  word: string
}

function Clicks({ label, word }: ClicksProps) {
  return (
    <>
      <ChartIcon />
      <span>
        {label} <span className="text-ink-muted">{word}</span>
      </span>
    </>
  )
}

interface ClicksColumnProps {
  /** The longest count on the list, which sets the column's width. */
  widestClicks: string
  children: ReactNode
}

/**
 * Holds a pill at the right edge of a column as wide as the list's widest pill. An invisible pill
 * with that count shares the cell, so the width comes from the real font and nothing to its left
 * moves from row to row. A phone stacks no columns, so the pill sizes itself there.
 */
function ClicksColumn({ widestClicks, children }: ClicksColumnProps) {
  return (
    <div className="grid shrink-0 justify-items-end [&>*]:col-start-1 [&>*]:row-start-1">
      <Badge
        aria-hidden
        variant="outline"
        size="lg"
        className={cn(CLICKS_CLASSES, "invisible max-sm:hidden")}
      >
        <Clicks label={widestClicks} word="clicks" />
      </Badge>

      {children}
    </div>
  )
}

interface LinkRowProps {
  link: LinkItem
  widestClicks: string
  onEdit: () => void
  onArchive: () => void
  onRestore: () => void
  onDelete: () => void
}

/** One link: where it lives, where it goes, its tags, its clicks and what can be done to it. */
export function LinkRow({
  link,
  widestClicks,
  onEdit,
  onArchive,
  onRestore,
  onDelete,
}: LinkRowProps) {
  const limits = getLinkLimits(link)
  const label = getLinkLabel(link)
  const note = findLinkStatusNote(link.status)
  const hostname = findDestinationHostname(link.destination)
  const destination = getDestinationLabel(link.destination)
  const isActive = link.status === "active"
  const hasRecentClicks = link.dailyClicks.some(clicks => clicks > 0)
  const clicksWord = link.clicks === 1 ? "click" : "clicks"

  return (
    <li className={cn(ROW_CLASSES, listRowHoverClasses, rowPressClasses, "group relative")}>
      {hostname ? (
        <Favicon hostname={hostname} tile className={cn(!isActive && "opacity-50 grayscale")} />
      ) : (
        <ListTile />
      )}

      <div className={SHORT_LINK_CLASSES}>
        <Link
          to="/links/$linkId"
          params={{ linkId: link.id }}
          data-press-target
          className={cn(ROW_LINK_CLASSES, isActive ? "text-ink" : "text-ink-muted")}
        >
          {label}
        </Link>

        {note && (
          <HintBadge
            label={LINK_STATUSES[link.status]}
            hint={note}
            tone={link.status === "blocked" ? "danger" : "neutral"}
            prefix={link.status === "blocked" ? <BlockedIcon /> : <ArchiveIcon />}
            className={ABOVE_ROW_LINK}
          />
        )}

        {link.isSharedDomain && limits.slug && (
          <HintBadge
            label="Permanent"
            hint="Shared domain. The slug can't change."
            variant="outline"
            prefix={<LockIcon />}
            className={ABOVE_ROW_LINK}
          />
        )}

        {isActive && (
          <CopyButton
            value={getShortUrl(link)}
            variant="ghost"
            bordered={false}
            size="xs"
            tooltip="Copy link"
            aria-label={`Copy ${label}`}
            className={cn(COPY_CLASSES, ABOVE_ROW_LINK, REVEAL_CLASSES)}
          />
        )}
      </div>

      <div className={TRAIL_CLASSES}>
        <p className={DESTINATION_CLASSES}>
          <ArrowRightIcon className="size-3.5 shrink-0" />

          {isActive ? (
            <a
              href={link.destination}
              target="_blank"
              rel="noreferrer"
              title={link.destination}
              className={cn(ABOVE_ROW_LINK, "min-w-0 truncate hover:text-ink hover:underline")}
            >
              {destination}
            </a>
          ) : (
            <span title={link.destination} className="min-w-0 truncate">
              {destination}
            </span>
          )}
        </p>
      </div>

      {link.tags.length > 0 ? (
        <LinkTags tags={link.tags} />
      ) : (
        <span aria-hidden className={TAGS_CLASSES} />
      )}

      <ZonedTime date={link.createdAt} className={DATE_CLASSES} />

      <div className={FIGURES_CLASSES}>
        {/* No recent clicks leaves the column empty, so nothing beside it moves. */}
        <Sparkline
          data={link.dailyClicks}
          className={cn(SPARKLINE_CLASSES, !hasRecentClicks && "invisible")}
        />

        <ClicksColumn widestClicks={widestClicks}>
          <Badge
            variant="outline"
            size="lg"
            aria-label={`${formatCount(link.clicks)} ${clicksWord}`}
            className={CLICKS_CLASSES}
          >
            <Clicks label={formatCompactCount(link.clicks)} word={clicksWord} />
          </Badge>
        </ClicksColumn>
      </div>

      <Menu>
        <MenuTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Actions for ${label}`}
              prefix={<MoreIcon />}
              className={cn(MENU_CLASSES, ABOVE_ROW_LINK, REVEAL_CLASSES)}
            />
          }
        />

        <MenuContent align="end" label={`Actions for ${label}`}>
          {isActive && (
            <MenuItem
              render={
                <a
                  href={getShortUrl(link)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Open ${label} in a new tab`}
                />
              }
            >
              <ExternalLinkIcon />
              Open short link
            </MenuItem>
          )}

          <MenuItem disabledReason={limits.edit} onClick={onEdit}>
            <EditIcon />
            Edit
          </MenuItem>

          {link.status === "archived" ? (
            <MenuItem onClick={onRestore}>
              <RestoreIcon />
              Restore
            </MenuItem>
          ) : (
            <MenuItem disabledReason={limits.archive} onClick={onArchive}>
              <ArchiveIcon />
              Archive
            </MenuItem>
          )}

          <MenuSeparator />

          <MenuItem danger disabledReason={limits.delete} onClick={onDelete}>
            <DeleteIcon />
            Delete
          </MenuItem>
        </MenuContent>
      </Menu>
    </li>
  )
}

const SKELETON_WIDTHS = [
  { link: "w-36", destination: "w-56" },
  { link: "w-28", destination: "w-40" },
  { link: "w-44", destination: "w-64" },
]

interface LinkListSkeletonProps {
  rows: number
}

/** A loaded row with its text blanked, in the same columns. */
export function LinkListSkeleton({ rows }: LinkListSkeletonProps) {
  return (
    <Card divided aria-busy aria-label="Loading links">
      {Array.from({ length: rows }, (_, index) => {
        const widths = SKELETON_WIDTHS[index % SKELETON_WIDTHS.length]

        return (
          <div key={index} className={ROW_CLASSES}>
            <Skeleton className="size-8 shrink-0" />

            <div className={cn(SHORT_LINK_CLASSES, "min-h-5")}>
              <Skeleton className={cn("h-3.5 max-w-full", widths?.link)} />
              <Skeleton className="size-3.5 shrink-0" />
            </div>

            <div className={TRAIL_CLASSES}>
              <div className={DESTINATION_CLASSES}>
                <Skeleton className="size-3.5 shrink-0" />
                <Skeleton className={cn("h-3 max-w-full", widths?.destination)} />
              </div>
            </div>

            <div className={cn(TAGS_CLASSES, "flex justify-end gap-1")}>
              <Skeleton className="h-5 w-14 shrink-0" />
              <Skeleton className={cn("h-5 w-16", TWO_TAGS_ONLY_CLASSES)} />
            </div>

            <div className={cn(DATE_CLASSES, "flex justify-end")}>
              <Skeleton className="h-3 w-12" />
            </div>

            <div className={FIGURES_CLASSES}>
              <Skeleton className={SPARKLINE_CLASSES} />
              <ClicksColumn widestClicks={DEFAULT_WIDEST_CLICKS}>
                <Skeleton className="h-7 w-20" />
              </ClicksColumn>
            </div>

            <Skeleton className={MENU_CLASSES} />
          </div>
        )
      })}
    </Card>
  )
}
