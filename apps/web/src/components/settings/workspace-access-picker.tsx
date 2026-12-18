import type { WorkspaceGrant } from "@slype/core/api-keys"
import { hasRole } from "@slype/core/members"
import { Checkbox } from "@underpin/ui/checkbox"
import { keyBy } from "@underpin/utils"
import { useId } from "react"
import { useWorkspaces } from "~/lib/workspaces"

interface WriteAccessProps {
  grant: WorkspaceGrant
  canManage: boolean
  forApp: boolean
  onChange: (grant: WorkspaceGrant) => void
}

function WriteAccess({ grant, canManage, forApp, onChange }: WriteAccessProps) {
  return (
    <div className="flex flex-col gap-2 pb-3 pl-6">
      <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-11">
        <Checkbox
          checked={grant.access === "write"}
          disabled={!canManage}
          onCheckedChange={checked => onChange({ ...grant, access: checked ? "write" : "read" })}
        />
        {forApp
          ? "Also create and edit links, tags and domains"
          : "Also create, edit and delete links, tags and domains"}
      </label>
      {!canManage && (
        <p className="text-sm text-ink-muted">
          You can remove access here. Only admins can change access.
        </p>
      )}
    </div>
  )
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
  const workspaces = useWorkspaces()
  const errorId = useId()
  const originals = keyBy(initial, grant => grant.workspaceId)
  const selections = keyBy(value, grant => grant.workspaceId)
  return (
    <fieldset
      className="flex min-w-0 flex-col"
      disabled={disabled}
      aria-describedby={error && errorId}
    >
      <legend className="mb-1.5 font-medium text-sm">Workspace access</legend>
      {workspaces.map(({ id, name, role, slug }) => {
        const original = originals[id]
        const canManage = hasRole(role, "admin")
        if (!canManage && !original) {
          return null
        }
        const selected = selections[id]
        return (
          <fieldset key={id} className="min-w-0" aria-label={name}>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-11">
              <Checkbox
                checked={!!selected}
                onCheckedChange={checked => {
                  const others = value.filter(grant => grant.workspaceId !== id)
                  onChange(
                    checked ? [...others, original ?? { workspaceId: id, access: "read" }] : others,
                  )
                }}
              />
              <span className="wrap-anywhere font-medium">{name}</span>
              {name.toLowerCase() !== slug && (
                <span className="truncate text-ink-muted">{slug}</span>
              )}
            </label>
            {selected && (
              <WriteAccess
                grant={selected}
                forApp={forApp}
                canManage={canManage}
                onChange={next =>
                  onChange(value.map(grant => (grant.workspaceId === id ? next : grant)))
                }
              />
            )}
          </fieldset>
        )
      })}
      {error && (
        <p id={errorId} className="text-danger-ink text-sm">
          {error}
        </p>
      )}
    </fieldset>
  )
}
