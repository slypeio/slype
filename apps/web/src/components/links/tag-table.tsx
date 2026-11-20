import { useRouter } from "@tanstack/react-router"
import { DataTableRowLink } from "@underpin/ui/data-table"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { MenuItem, MenuSeparator } from "@underpin/ui/menu"
import { TableActionsCell, TableCell, TableDateCell, TableNumberCell } from "@underpin/ui/table"
import { createContext, type ReactNode, use } from "react"
import { DeleteIcon, EditIcon, TagIcon } from "~/components/icons"
import { RowMenu } from "~/components/row-menu"
import { StaticTable } from "~/components/static-table"
import { ZonedTime } from "~/components/zoned-time"
import type { TagItem } from "~/lib/links"
import { formatCount } from "~/lib/stats"

/** What a row's menu does, handed down through context so the columns stay one stable list. */
interface TagActions {
  onEdit: (tag: TagItem) => void
  onDelete: (tag: TagItem) => void
}

const TagActionsContext = createContext<TagActions | null>(null)

interface TagMenuProps {
  tag: TagItem
}

function TagMenu({ tag }: TagMenuProps) {
  const actions = use(TagActionsContext)

  if (!actions) {
    return null
  }

  return (
    <RowMenu label={`Actions for ${tag.name}`}>
      <MenuItem onClick={() => actions.onEdit(tag)}>
        <EditIcon />
        Edit
      </MenuItem>

      <MenuSeparator />

      <MenuItem danger onClick={() => actions.onDelete(tag)}>
        <DeleteIcon />
        Delete
      </MenuItem>
    </RowMenu>
  )
}

const column = createDataTableColumnHelper<TagItem>()

const COLUMNS = column.columns([
  column.display({
    id: "tag",
    header: "Tag",
    cell: ({ row: { original: tag } }) => (
      <TableCell className="gap-2.5">
        <TagIcon className="size-4 shrink-0 text-ink-muted" />
        <DataTableRowLink className="font-medium">{tag.name}</DataTableRowLink>
      </TableCell>
    ),
  }),
  column.display({
    id: "links",
    header: "Links",
    meta: { width: "5rem", align: "end" },
    cell: ({ row }) => <TableNumberCell>{formatCount(row.original.linkCount)}</TableNumberCell>,
  }),
  column.display({
    id: "createdAt",
    header: "Created",
    meta: { width: "6.5rem", align: "end", priority: "medium" },
    cell: ({ row }) => (
      <TableDateCell>
        <ZonedTime date={row.original.createdAt} />
      </TableDateCell>
    ),
  }),
  column.display({
    id: "menu",
    header: () => <span className="sr-only">Actions</span>,
    meta: { width: "3.5rem", skeleton: false },
    cell: ({ row }) => (
      <TableActionsCell>
        <TagMenu tag={row.original} />
      </TableActionsCell>
    ),
  }),
])

interface TagTableProps extends TagActions {
  tags: TagItem[] | undefined
  loading: boolean
  /** Stands in for the rows when there are none: empty or failed. */
  message: ReactNode
}

/** The workspace's tags, each row opening the link list filtered by it. */
export function TagTable({ tags, loading, message, onEdit, onDelete }: TagTableProps) {
  const router = useRouter()

  return (
    <TagActionsContext value={{ onEdit, onDelete }}>
      <StaticTable
        aria-label="Tags"
        columns={COLUMNS}
        data={tags}
        getRowId={tag => tag.id}
        getRowLabel={tag => tag.name}
        loading={loading}
        message={message}
        getRowHref={tag => router.buildLocation({ to: "/links", search: { tagId: tag.id } }).href}
      />
    </TagActionsContext>
  )
}
