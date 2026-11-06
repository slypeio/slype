import { Badge } from "@dirstack/ui/badge"
import { Button } from "@dirstack/ui/button"
import { CopyButton } from "@dirstack/ui/copy-button"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@dirstack/ui/menu"
import { Link } from "@tanstack/react-router"
import {
  ArchiveIcon,
  ChartIcon,
  DeleteIcon,
  EditIcon,
  MoreIcon,
  RestoreIcon,
} from "~/web/components/icons"
import {
  formatClicks,
  getLinkLabel,
  getLinkLimits,
  getLinkStatusNote,
  getShortUrl,
  LINK_STATUSES,
  type LinkItem,
} from "~/web/lib/links"

// More tags than this collapse into a count, so one busy link cannot make its row tall.
const VISIBLE_TAGS = 2

interface LinkRowProps {
  link: LinkItem
  onEdit: () => void
  onArchive: () => void
  onRestore: () => void
  onDelete: () => void
}

/** One link: where it lives, where it goes, its tags, its clicks and what can be done to it. */
export function LinkRow({ link, onEdit, onArchive, onRestore, onDelete }: LinkRowProps) {
  const limits = getLinkLimits(link)
  const label = getLinkLabel(link)
  const note = getLinkStatusNote(link.status)
  const isActive = link.status === "active"
  const hiddenTags = link.tags.length - VISIBLE_TAGS

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 transition-colors duration-150 ease-out-expo hover:bg-fill-subtle sm:flex-nowrap">
      <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-3.5rem)]">
        <div className="flex min-w-0 items-center gap-1.5">
          {isActive ? (
            <a
              href={getShortUrl(link)}
              target="_blank"
              rel="noreferrer"
              className="truncate font-medium text-copy text-ink hover:underline"
            >
              {label}
            </a>
          ) : (
            <span className="truncate font-medium text-copy text-ink-muted">{label}</span>
          )}

          {isActive ? (
            <CopyButton
              value={getShortUrl(link)}
              variant="ghost"
              bordered={false}
              size="xs"
              tooltip="Copy link"
              aria-label={`Copy ${label}`}
              className="pointer-coarse:-my-2 pointer-coarse:size-10"
            />
          ) : (
            <Badge tone={link.status === "blocked" ? "danger" : "neutral"} className="shrink-0">
              {LINK_STATUSES[link.status]}
            </Badge>
          )}
        </div>

        <p className="truncate text-ink-muted text-xs">
          {link.title && <span className="text-ink-secondary">{link.title} · </span>}
          {link.destination}
        </p>

        {note && <p className="text-ink-muted text-xs">{note}</p>}
      </div>

      {link.tags.length > 0 && (
        <ul
          aria-label="Tags"
          className="flex min-w-0 gap-1 max-sm:order-4 sm:shrink-0 sm:justify-end"
        >
          {link.tags.slice(0, VISIBLE_TAGS).map(tag => (
            <li key={tag.id} className="min-w-0">
              <Badge className="max-w-28" render={<Link to="/links" search={{ tagId: tag.id }} />}>
                {/* On a child, because `text-overflow` has no effect on a flex container. */}
                <span className="truncate">{tag.name}</span>
              </Badge>
            </li>
          ))}

          {hiddenTags > 0 && (
            <li>
              <Badge variant="outline">+{hiddenTags}</Badge>
            </li>
          )}
        </ul>
      )}

      <p className="shrink-0 text-copy whitespace-nowrap text-ink tabular-nums max-sm:order-3 sm:w-28 sm:text-right">
        {formatClicks(link.clicks)}
        <span className="text-ink-muted">{link.clicks === 1 ? " click" : " clicks"}</span>
      </p>

      <Menu>
        <MenuTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Actions for ${label}`}
              prefix={<MoreIcon />}
              className="shrink-0 pointer-coarse:size-10 max-sm:order-2"
            />
          }
        />

        <MenuContent align="end" label={`Actions for ${label}`}>
          <MenuItem render={<Link to="/links/$linkId/stats" params={{ linkId: link.id }} />}>
            <ChartIcon />
            Stats
          </MenuItem>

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
