import { API_KEY_SCOPES, type ApiKeyScope, type WorkspaceGrant } from "@slype/core/api-keys"
import { hasRole } from "@slype/core/members"
import { useQuery } from "@tanstack/react-query"
import { Button } from "@underpin/ui/button"
import { Checkbox } from "@underpin/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@underpin/ui/select"
import { keyBy } from "@underpin/utils"
import { useId } from "react"
import { getDomainsQuery } from "~/lib/domain-queries"
import { getKeyLimitLabel } from "~/lib/domains"
import { getDomainOptions } from "~/lib/links"
import { useWorkspaces } from "~/lib/workspaces"

const ALL_DOMAINS = "all"
const LABELS: Record<ApiKeyScope, string> = {
  "links:read": "Read links",
  "links:write": "Manage links",
  "tags:read": "Read tags",
  "tags:write": "Manage tags",
  "domains:read": "List domains",
  "domains:write": "Manage domains",
  "stats:read": "Read click stats",
}

interface PermissionsProps {
  grant: WorkspaceGrant
  canManage: boolean
  onChange: (grant: WorkspaceGrant) => void
}

function Permissions({ grant, canManage, onChange }: PermissionsProps) {
  const { workspaceId, domainId, scopes } = grant
  const domains = useQuery(getDomainsQuery(workspaceId))
  const choices = domains.data ?? []
  const options = {
    [ALL_DOMAINS]: "All domains",
    ...getDomainOptions(choices),
    ...(domainId ? { [domainId]: getKeyLimitLabel(domainId, choices) } : {}),
  }

  return (
    <div className="flex flex-col gap-2 pb-3 pl-6">
      <div className="grid gap-x-2 sm:grid-cols-2">
        {API_KEY_SCOPES.map(scope => (
          <label
            key={scope}
            className="flex min-h-8 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-11"
          >
            <Checkbox
              checked={scopes.includes(scope)}
              disabled={!canManage}
              onCheckedChange={checked => {
                const others = scopes.filter(value => value !== scope)
                onChange({ ...grant, scopes: checked ? [...others, scope] : others })
              }}
            />
            {LABELS[scope]}
            {scope === "domains:write" && !canManage && scopes.includes(scope) && " (inactive)"}
          </label>
        ))}
      </div>
      {!scopes.length && <p className="text-danger-ink text-sm">Choose at least one permission.</p>}
      <Select
        items={options}
        disabled={!canManage || !domains.data}
        value={domainId ?? ALL_DOMAINS}
        onValueChange={value => {
          if (value) {
            onChange({ ...grant, domainId: value === ALL_DOMAINS ? null : value })
          }
        }}
      >
        <SelectTrigger aria-label="Domain access" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Object.entries(options).map(([id, label]) => (
            <SelectItem key={id} value={id} label={label}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {domains.isError && (
        <div className="flex items-center gap-2 text-sm text-danger-ink">
          Could not load domains.
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => void domains.refetch()}
          >
            Retry
          </Button>
        </div>
      )}
      {domainId && scopes.includes("tags:write") && (
        <p className="text-sm text-ink-muted">
          This key can create tags. Renaming or deleting tags needs access to all domains.
        </p>
      )}
      {canManage && domainId && scopes.includes("domains:write") && (
        <p className="text-sm text-ink-muted">
          This key can change or delete only the selected domain. It cannot add domains.
        </p>
      )}
      {!canManage && (
        <p className="text-sm text-ink-muted">
          You can remove access here. Only admins can change permissions or manage domains.
        </p>
      )}
    </div>
  )
}

interface WorkspaceAccessPickerProps {
  initial: WorkspaceGrant[]
  value: WorkspaceGrant[]
  onChange: (grants: WorkspaceGrant[]) => void
  error?: string
}

export function WorkspaceAccessPicker({
  initial,
  value,
  onChange,
  error,
}: WorkspaceAccessPickerProps) {
  const workspaces = useWorkspaces()
  const errorId = useId()
  const originals = keyBy(initial, grant => grant.workspaceId)
  const selections = keyBy(value, grant => grant.workspaceId)
  return (
    <fieldset className="flex flex-col" aria-describedby={error && errorId}>
      <legend className="mb-1.5 font-medium text-sm">Workspace access</legend>
      {workspaces.map(({ id, name, role, slug }) => {
        const original = originals[id]
        const canManage = hasRole(role, "admin")
        if (!canManage && !original) {
          return null
        }
        const selected = selections[id]
        return (
          <fieldset key={id} aria-label={name}>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-11">
              <Checkbox
                checked={!!selected}
                onCheckedChange={checked => {
                  const others = value.filter(grant => grant.workspaceId !== id)
                  onChange(
                    checked
                      ? [
                          ...others,
                          original ?? { workspaceId: id, domainId: null, scopes: ["links:read"] },
                        ]
                      : others,
                  )
                }}
              />
              <span className="font-medium">{name}</span>
              {name.toLowerCase() !== slug && (
                <span className="truncate text-ink-muted">{slug}</span>
              )}
            </label>
            {selected && (
              <Permissions
                grant={selected}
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
