import { useEffect, useRef, useState } from "react"
import { CancelIcon, CopiedIcon, CopyIcon } from "~/components/icons"
import { cn } from "~/lib/variants"

type CopyStatus = "idle" | "copied" | "failed"

const LABELS: Record<CopyStatus, string> = {
  idle: "Copy",
  copied: "Copied",
  failed: "Copy failed",
}

const ICONS = { idle: CopyIcon, copied: CopiedIcon, failed: CancelIcon }

// How long the button shows the outcome before it reads "Copy" again.
const RESET_MS = 2000

/** Copies `value` and shows the outcome for two seconds, then reads "Copy" again. */
export function CopyButton({ value, className }: { value: string; className?: string }) {
  const [status, setStatus] = useState<CopyStatus>("idle")
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  async function copy() {
    let next: CopyStatus = "copied"
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      next = "failed"
    }

    setStatus(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setStatus("idle"), RESET_MS)
  }

  const Icon = ICONS[status]

  return (
    <button
      type="button"
      // The new label is read out, since the change is the only sign the copy worked.
      aria-live="polite"
      onClick={copy}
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
