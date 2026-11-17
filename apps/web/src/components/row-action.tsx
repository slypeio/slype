import { Button } from "@underpin/ui/button"
import { cn } from "@underpin/ui/variants"
import type { ComponentProps } from "react"

type RowActionProps = Omit<ComponentProps<typeof Button>, "variant" | "size">

/**
 * The square button at a row's end, such as its actions menu or its stats. Bordered, so it reads
 * as a button on a row that is itself a link, and grown to a finger's size on a touch screen.
 */
export function RowAction({ className, ...props }: RowActionProps) {
  return (
    <Button
      variant="secondary"
      size="sm"
      className={cn("shrink-0 pointer-coarse:size-10", className)}
      {...props}
    />
  )
}
