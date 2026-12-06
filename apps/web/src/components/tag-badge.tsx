import type { TagColor } from "@slype/core/links"
import { Badge } from "@underpin/ui/badge"
import { cn } from "@underpin/ui/variants"
import type { ComponentProps } from "react"

interface TagDotProps extends ComponentProps<"span"> {
  color: TagColor
}

/** A tag's colour as a small dot, beside its name in a picker or a list. */
export function TagDot({ color, className, ...props }: TagDotProps) {
  return (
    <span
      aria-hidden
      data-tag-color={color}
      className={cn("inline-block size-2 shrink-0 rounded-full bg-(color:--tag)", className)}
      {...props}
    />
  )
}

interface TagBadgeProps extends Pick<
  ComponentProps<typeof Badge>,
  "size" | "render" | "className" | "children"
> {
  color: TagColor
}

/** A tag's name on a fill tinted with its colour. */
export function TagBadge({ color, className, ...props }: TagBadgeProps) {
  return (
    <Badge
      data-tag-color={color}
      className={cn(
        "bg-(color:--tag)/15 text-(--tag-ink) hover:[&[href],&[type]]:bg-(color:--tag)/25",
        className,
      )}
      {...props}
    />
  )
}
