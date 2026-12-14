import { type CopyStatus, useClipboard } from "@underpin/ui/clipboard"
import { CancelIcon, CheckIcon, CopyIcon } from "@underpin/ui/icons"
import { cn } from "~/lib/variants"

const LABELS: Record<CopyStatus, string> = {
  idle: "Copy",
  copied: "Copied",
  failed: "Copy failed",
}

const ICONS = { idle: CopyIcon, copied: CheckIcon, failed: CancelIcon }

interface CopyButtonProps {
  value: string
  className?: string
}

/** Copies `value` and shows the outcome for two seconds, then reads "Copy" again. */
export function CopyButton({ value, className }: CopyButtonProps) {
  const { copy, status } = useClipboard()
  const Icon = ICONS[status]

  return (
    <button
      type="button"
      // The new label is read out, since the change is the only sign the copy worked.
      aria-live="polite"
      onClick={() => void copy(value)}
      className={cn(
        "flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 font-sans text-site-label text-ink-secondary transition-colors hover:bg-fill-subtle hover:text-ink",
        className,
      )}
    >
      <Icon
        className={cn(
          "size-3.5",
          status === "copied" && "text-success-ink",
          status === "failed" && "text-danger-ink",
        )}
      />
      {LABELS[status]}
    </button>
  )
}
