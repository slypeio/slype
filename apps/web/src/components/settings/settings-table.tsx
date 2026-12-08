import { Table, type TableColumn, TableBody, TableSkeletonRow } from "@underpin/ui/table"
import type { ReactNode } from "react"

// The record, a detail such as its role, then its actions. The last two take their content's
// width, so a phone keeps the most room for the name.
const COLUMNS: TableColumn[] = [
  { width: "minmax(0,1fr)" },
  { width: "auto" },
  { width: "auto", align: "end", skeleton: false },
]

interface SettingsTableProps {
  "aria-label": string
  isPending: boolean
  /** How many placeholder rows stand in while the list loads. */
  skeletonRows: number
  /** The rows, and the message for an error or an empty list. */
  children: ReactNode
}

/** A settings-style list, such as members or API keys, with skeleton rows while it loads. */
export function SettingsTable({ isPending, skeletonRows, children, ...props }: SettingsTableProps) {
  return (
    <Table layout="list" columns={COLUMNS} {...props}>
      <TableBody>
        {isPending &&
          Array.from({ length: skeletonRows }, (_, index) => (
            <TableSkeletonRow key={index} size="identity" index={index} />
          ))}

        {children}
      </TableBody>
    </Table>
  )
}
