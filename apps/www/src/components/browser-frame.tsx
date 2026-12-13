import type { ReactNode } from "react"

interface BrowserFrameProps {
  url: string
  children: ReactNode
}

/**
 * A window bar with three dots and the address, around a screenshot. The bar is decoration, so
 * it is hidden from assistive technology, and the screenshot's alt text describes the picture.
 */
export function BrowserFrame({ url, children }: BrowserFrameProps) {
  return (
    <div className="rounded-xl border bg-surface px-1.5 pb-1.5 shadow-overlay md:rounded-2xl md:px-2 md:pb-2">
      <div aria-hidden="true" className="relative flex h-7 items-center gap-1.5 px-1.5 md:h-10">
        {[0, 1, 2].map(index => (
          <span key={index} className="size-2 rounded-full bg-fill md:size-2.5" />
        ))}
        <span className="absolute top-1/2 left-1/2 -translate-1/2 truncate rounded-md bg-fill-subtle px-3 py-0.5 font-mono text-2xs text-ink-secondary md:text-xs">
          {url}
        </span>
      </div>
      <div className="overflow-hidden rounded-lg border md:rounded-xl">{children}</div>
    </div>
  )
}
