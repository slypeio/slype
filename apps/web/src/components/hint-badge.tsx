import { Badge } from "@underpin/ui/badge"
import { showTooltip, Tooltip } from "@underpin/ui/tooltip"
import { cn } from "@underpin/ui/variants"
import { type ComponentProps, type MouseEvent, useId } from "react"

interface HintBadgeProps extends Omit<
  ComponentProps<typeof Badge>,
  "render" | "children" | "dot" | "pulse"
> {
  label: string
  /** The sentence behind the badge, for anyone who asks. */
  hint: string
}

/**
 * A badge with more to say. It is a button, so a keyboard reaches the tooltip. A tooltip opens on
 * hover and focus alone, and closes on a press, so a tap opens it again once the press is over.
 */
export function HintBadge({ label, hint, className, ...badge }: HintBadgeProps) {
  const id = useId()

  function handleClick({ nativeEvent }: MouseEvent) {
    if ((nativeEvent as PointerEvent).pointerType !== "mouse") {
      setTimeout(() => showTooltip(id))
    }
  }

  return (
    <Tooltip id={id} tooltip={hint}>
      <Badge
        // The hit area grows past the badge on a coarse pointer, and the row's layout stays.
        className={cn(
          "relative shrink-0 cursor-help pointer-coarse:after:absolute pointer-coarse:after:-inset-3",
          className,
        )}
        render={<button type="button" aria-label={`${label}. ${hint}`} onClick={handleClick} />}
        {...badge}
      >
        {label}
      </Badge>
    </Tooltip>
  )
}
