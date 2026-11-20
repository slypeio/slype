import { Button } from "@underpin/ui/button"
import { Menu, MenuContent, MenuTrigger } from "@underpin/ui/menu"
import type { ReactNode } from "react"
import { MoreIcon } from "~/components/icons"

interface RowMenuProps {
  /** Names what the menu acts on: "Actions for go.acme.dev/launch". */
  label: string
  children: ReactNode
}

/** The "…" menu at a table row's end. Put it in a `TableActionsCell`, which shows it on hover. */
export function RowMenu({ label, children }: RowMenuProps) {
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            aria-label={label}
            variant="ghost"
            size="sm"
            prefix={<MoreIcon />}
            className="text-ink-muted pointer-coarse:size-10"
          />
        }
      />

      <MenuContent align="end" label={label}>
        {children}
      </MenuContent>
    </Menu>
  )
}
