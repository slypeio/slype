import { Button } from "@underpin/ui/button"
import { Input } from "@underpin/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@underpin/ui/select"
import { Skeleton } from "@underpin/ui/skeleton"
import { cn } from "@underpin/ui/variants"
import { useEffect, useRef, useState } from "react"
import { CancelIcon, SearchIcon } from "~/components/icons"
import {
  type DomainItem,
  getDomainOptions,
  hasLinkFilters,
  LINK_STATUSES,
  type LinkFilters,
  type TagItem,
} from "~/lib/links"

const SEARCH_DELAY_MS = 200

// Stands for no filter, because a select item needs a value.
const ALL = "all"

interface FilterSelectProps {
  label: string
  allLabel: string
  value: string | undefined
  options: Record<string, string>
  onChange: (value: string | undefined) => void
}

function FilterSelect({ label, allLabel, value, options, onChange }: FilterSelectProps) {
  const items = { [ALL]: allLabel, ...options }

  return (
    <Select
      items={items}
      value={value ?? ALL}
      onValueChange={next => onChange(next === ALL || next === null ? undefined : next)}
    >
      <SelectTrigger aria-label={label} className="min-w-0 sm:w-40">
        <SelectValue />
      </SelectTrigger>

      <SelectContent>
        {Object.entries(items).map(([itemValue, itemLabel]) => (
          <SelectItem key={itemValue} value={itemValue} label={itemLabel}>
            {itemLabel}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

interface LinkToolbarProps {
  filters: LinkFilters
  domains: DomainItem[]
  tags: TagItem[]
  /** The domain and tag filters depend on lists that have not arrived, so their places are held. */
  isLoading: boolean
  onChange: (filters: LinkFilters) => void
}

/** Search and the filters. Every value lives in the URL, so a filtered list can be shared. */
export function LinkToolbar({ filters, domains, tags, isLoading, onChange }: LinkToolbarProps) {
  const [text, setText] = useState(filters.search ?? "")
  const [appliedSearch, setAppliedSearch] = useState(filters.search)
  const inputRef = useRef<HTMLInputElement>(null)
  const isFiltered = hasLinkFilters(filters) || text.trim() !== ""

  // The URL changed without typing: the back button, or clearing the filters. A search that came
  // from this field stays as typed, because the URL holds it without its trailing space.
  if (filters.search !== appliedSearch) {
    setAppliedSearch(filters.search)

    if (text.trim() !== (filters.search ?? "")) {
      setText(filters.search ?? "")
    }
  }

  useEffect(() => {
    const search = text.trim() || undefined

    if (search === filters.search) {
      return
    }

    const timer = setTimeout(() => onChange({ ...filters, search }), SEARCH_DELAY_MS)

    return () => clearTimeout(timer)
  }, [text, filters, onChange])

  function handleClear() {
    setText("")
    onChange({})
    inputRef.current?.focus()
  }

  return (
    <div className="flex flex-wrap items-center gap-2 max-sm:grid max-sm:grid-cols-2">
      {/* The reset sits inside the search field, so the filters after it never move. */}
      <div className="relative min-w-0 flex-1 max-sm:col-span-2 sm:min-w-56">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-ink-muted" />

        <Input
          ref={inputRef}
          value={text}
          placeholder="Search links"
          maxLength={200}
          aria-label="Search links"
          className={cn("pl-8.5", isFiltered && "pr-9 md:pr-20")}
          onChange={event => setText(event.target.value)}
        />

        {isFiltered && (
          <Button
            variant="ghost"
            size="xs"
            prefix={<CancelIcon />}
            aria-label="Clear the search and filters"
            className="absolute top-1/2 right-1 -translate-y-1/2"
            onClick={handleClear}
          >
            <span className="max-md:hidden">Clear</span>
          </Button>
        )}
      </div>

      {isLoading && (
        <>
          <Skeleton className="h-control min-w-0 sm:w-40" />
          <Skeleton className="h-control min-w-0 sm:w-40" />
        </>
      )}

      {domains.length > 1 && (
        <FilterSelect
          label="Filter by domain"
          allLabel="All domains"
          value={filters.domainId}
          options={getDomainOptions(domains)}
          onChange={domainId => onChange({ ...filters, domainId })}
        />
      )}

      {tags.length > 0 && (
        <FilterSelect
          label="Filter by tag"
          allLabel="All tags"
          value={filters.tagId}
          options={Object.fromEntries(tags.map(({ id, name }) => [id, name]))}
          onChange={tagId => onChange({ ...filters, tagId })}
        />
      )}

      <FilterSelect
        label="Filter by status"
        allLabel="All statuses"
        value={filters.status}
        options={LINK_STATUSES}
        onChange={status => onChange({ ...filters, status: status as LinkFilters["status"] })}
      />
    </div>
  )
}
