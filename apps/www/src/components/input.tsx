import type { ComponentProps } from "react"
import { cn } from "~/lib/variants"

/** The site's text field: 40px high and round, to sit beside a `md` button. */
export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "h-10 w-full min-w-0 appearance-none rounded-full border border-edge-strong bg-field px-4 text-site-body text-ink shadow-control",
        "transition-[border-color] duration-75 placeholder:text-ink-muted hover:border-edge-solid",
        className,
      )}
      {...props}
    />
  )
}
