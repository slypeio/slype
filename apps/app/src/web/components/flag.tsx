import { GlobeIcon } from "~/web/components/icons"

// Every 4:3 flag from flag-icons, keyed by file path. Each one ships as its own hashed file and
// loads only when a row shows it. `no-inline` keeps Vite from turning the small ones into data
// URIs, which would put every flag in the JavaScript.
const FLAG_URLS = import.meta.glob<string>("/node_modules/flag-icons/flags/4x3/*.svg", {
  eager: true,
  query: "?url&no-inline",
  import: "default",
})

interface FlagProps {
  code: string | null
}

/** A 16×12 country flag. A globe stands in for a click with no country or a code with no flag. */
export function Flag({ code }: FlagProps) {
  const src = FLAG_URLS[`/node_modules/flag-icons/flags/4x3/${code?.trim().toLowerCase()}.svg`]

  if (!src) {
    return <GlobeIcon className="size-4 text-ink-muted" />
  }

  return (
    <img
      src={src}
      alt=""
      width={16}
      height={12}
      loading="lazy"
      className="h-3 w-4 rounded-xs object-cover outline outline-ink/10 -outline-offset-1"
    />
  )
}
