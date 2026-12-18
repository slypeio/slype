import { ACCESS_LEVELS, type WorkspaceGrant } from "@slype/core/api-keys"
import { hasRole } from "@slype/core/members"
import { Checkbox } from "@underpin/ui/checkbox"
import { SegmentedControl, SegmentedControlItem } from "@underpin/ui/segmented-control"
import { keyBy } from "@underpin/utils"
import { useId } from "react"
import { ACCESS_LABELS } from "~/lib/access"
import { useWorkspaces } from "~/lib/workspaces"

const LEVEL_HINTS = {
  read: "Links, tags, domains and stats.",
  key: "Also create, edit and delete them. Domain changes need an admin.",
  app: "Also create and edit them, but never delete.",
}

interface WorkspaceAccessPickerProps {
  initial: WorkspaceGrant[]
  forApp?: boolean
  disabled?: boolean
  value: WorkspaceGrant[]
  onChange: (grants: WorkspaceGrant[]) => void
  error?: string
}

export function WorkspaceAccessPicker({
  initial,
  forApp = false,
  disabled,
  value,
  onChange,
  error,
}: WorkspaceAccessPickerProps) {
  const errorId = useId()
  const originals = keyBy(initial, grant => grant.workspaceId)
  const selections = keyBy(value, grant => grant.workspaceId)
  // A member keeps a grant from when they were an admin, and can only remove it.
  const workspaces = useWorkspaces().filter(
    ({ id, role }) => hasRole(role, "admin") || originals[id],
  )
  const hasLocked = workspaces.some(({ role }) => !hasRole(role, "admin"))
  return (
    <fieldset
      className="flex min-w-0 flex-col"
      disabled={disabled}
      aria-describedby={error && errorId}
    >
      <legend className="mb-1.5 font-medium text-sm">Workspace access</legend>
      {workspaces.map(({ id, name, role }) => {
        const selected = selections[id]
        return (
          <div
            key={id}
            className="flex min-h-10 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-1 pointer-coarse:min-h-11"
          >
            <label className="flex min-w-0 flex-[1_1_10rem] cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                checked={!!selected}
                onCheckedChange={checked => {
                  const others = value.filter(grant => grant.workspaceId !== id)
                  const grant = originals[id] ?? { workspaceId: id, access: "read" }
                  onChange(checked ? [...others, grant] : others)
                }}
              />
              <span className="min-w-0 truncate font-medium">{name}</span>
            </label>
            {selected && (
              <SegmentedControl
                className="ml-auto"
                size="sm"
                aria-label={`Access to ${name}`}
                value={selected.access}
                disabled={!hasRole(role, "admin")}
                onValueChange={access =>
                  onChange(
                    value.map(grant => (grant.workspaceId === id ? { ...grant, access } : grant)),
                  )
                }
              >
                {ACCESS_LEVELS.map(level => (
                  <SegmentedControlItem key={level} value={level}>
                    {ACCESS_LABELS[level]}
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
            )}
          </div>
        )
      })}
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-fill p-3 text-sm">
        <dt className="font-medium">{ACCESS_LABELS.read}</dt>
        <dd className="text-ink-muted">{LEVEL_HINTS.read}</dd>
        <dt className="font-medium">{ACCESS_LABELS.write}</dt>
        <dd className="text-ink-muted">{forApp ? LEVEL_HINTS.app : LEVEL_HINTS.key}</dd>
      </dl>
      {hasLocked && <p className="mt-2 text-sm text-ink-muted">Only admins can change access.</p>}
      {error && (
        <p id={errorId} className="text-danger-ink text-sm">
          {error}
        </p>
      )}
    </fieldset>
  )
}
