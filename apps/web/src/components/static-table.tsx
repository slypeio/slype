import type { RowData } from "@tanstack/react-table"
import { DataTable, type DataTableProps } from "@underpin/ui/data-table"
import type { DataTableState } from "@underpin/ui/data-table-state"
import { RouterRowLink } from "~/components/router-row-link"
import { formatCount } from "~/lib/stats"

/** A table with nothing to page, sort or search holds no state, so it keeps this one. */
const NO_STATE: DataTableState = {}

/** The rows while the list loads, one array so the table's input stays stable. */
const NO_ROWS: never[] = []

function ignoreStateChange() {}

interface StaticTableProps<TData extends RowData> extends Omit<
  DataTableProps<TData>,
  "data" | "state" | "onStateChange" | "pagination" | "renderRowLink" | "format"
> {
  /** Every row, or `undefined` while they load. */
  data: TData[] | undefined
}

/**
 * A short list that shows every row at once, such as domains or tags: no toolbar and no footer,
 * and rows that open through the router.
 */
export function StaticTable<TData extends RowData>({ data, ...props }: StaticTableProps<TData>) {
  return (
    <DataTable
      data={data ?? NO_ROWS}
      state={NO_STATE}
      onStateChange={ignoreStateChange}
      renderRowLink={<RouterRowLink />}
      format={formatCount}
      {...props}
    />
  )
}
