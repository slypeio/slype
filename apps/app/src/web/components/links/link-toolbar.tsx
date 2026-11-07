import { Button } from "@dirstack/ui/button"
import { SearchInput } from "@dirstack/ui/search-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@dirstack/ui/select"
import { Skeleton } from "@dirstack/ui/skeleton"
import { useEffect, useState } from "react"
import {
  type DomainItem,
  hasLinkFilters,
  LINK_STATUSES,
  type LinkFilters,
  type TagItem,
} from "~/web/lib/links"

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

interface LinkToolbarProps {
  filters: LinkFilters
  domains: DomainItem[]
  tags: TagItem[]
  /** The domain and tag filters depend on lists that have not arrived, so their places are held. */
  isLoading: boolean
  onChange: (filters: LinkFilters) => void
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

/** Search and the filters. Every value lives in the URL, so a filtered list can be shared. */
export function LinkToolbar({ filters, domains, tags, isLoading, onChange }: LinkToolbarProps) {
  const [text, setText] = useState(filters.search ?? "")
  const [appliedSearch, setAppliedSearch] = useState(filters.search)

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

  return (
    <div className="flex flex-wrap items-center gap-2 max-sm:grid max-sm:grid-cols-2">
      <SearchInput
        value={text}
        placeholder="Search links"
        maxLength={200}
        aria-label="Search links"
        className="min-w-0 flex-1 max-sm:col-span-2 sm:min-w-56"
        onValueChange={setText}
      />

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
          options={Object.fromEntries(domains.map(({ id, hostname }) => [id, hostname]))}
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

      {hasLinkFilters(filters) && (
        <Button variant="ghost" onClick={() => onChange({})}>
          Clear filters
        </Button>
      )}
    </div>
  )
}
