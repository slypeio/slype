import type { ReactNode } from "react"
import { cn } from "~/lib/variants"

interface SectionTitleProps {
  title: ReactNode
  subtitle?: ReactNode
  className?: string
}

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
