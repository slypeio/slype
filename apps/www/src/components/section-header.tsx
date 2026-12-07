import { cn } from "@underpin/ui/variants"
import type { ReactNode } from "react"

interface SectionHeaderProps {
  eyebrow: string
  /** The title's first line, in ink. */
  title: ReactNode
  /** The title's second line, in muted ink. */
  subtitle?: ReactNode
  lead?: ReactNode
  align?: "left" | "center"
  className?: string
}

/** A section's eyebrow pill, a title of one or two lines, and an optional lead. */
export function SectionHeader({
  eyebrow,
  title,
  subtitle,
  lead,
  align = "left",
  className,
}: SectionHeaderProps) {
  return (
    <div
      className={cn(
        "flex max-w-160 flex-col",
        align === "center" ? "mx-auto items-center text-center" : "items-start",
        className,
      )}
    >
      <p className="rounded-full border bg-surface px-2.5 py-0.5 text-site-caption-strong text-ink-secondary">
        {eyebrow}
      </p>
      <h2 className="mt-4 font-display text-site-heading-mobile text-balance md:text-site-heading">
        <span className="block text-ink">{title}</span>
        {subtitle && <span className="block text-ink-muted">{subtitle}</span>}
      </h2>
      {lead && (
        <p className="mt-4 text-site-prose text-ink-secondary md:text-site-lead-section">{lead}</p>
      )}
    </div>
  )
}
