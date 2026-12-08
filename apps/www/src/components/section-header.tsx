import type { ReactNode } from "react"
import { cn } from "~/lib/variants"

interface SectionTitleProps {
  /** The title's first line, in ink. */
  title: ReactNode
  /** The title's second line, in muted ink. */
  subtitle?: ReactNode
  className?: string
}

/** A section's title of one or two lines. */
export function SectionTitle({ title, subtitle, className }: SectionTitleProps) {
  return (
    <h2
      className={cn(
        "font-display text-site-heading-mobile text-balance md:text-site-heading",
        className,
      )}
    >
      <span className="block text-ink">{title}</span>
      {subtitle && <span className="block text-ink-muted">{subtitle}</span>}
    </h2>
  )
}

interface SectionHeaderProps extends Omit<SectionTitleProps, "className"> {
  eyebrow: string
}

/** A section's eyebrow pill above its title. */
export function SectionHeader({ eyebrow, ...props }: SectionHeaderProps) {
  return (
    <div className="flex max-w-160 flex-col items-start">
      <p className="rounded-full border bg-surface px-2.5 py-0.5 text-site-caption-strong text-ink-secondary">
        {eyebrow}
      </p>
      <SectionTitle className="mt-4" {...props} />
    </div>
  )
}
