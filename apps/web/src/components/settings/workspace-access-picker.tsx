import {
  API_KEY_SCOPES,
  APP_READ_SCOPES,
  APP_SCOPES,
  type WorkspaceGrant,
} from "@slype/core/api-keys"
import { hasRole } from "@slype/core/members"
import { useQuery } from "@tanstack/react-query"
import { Button } from "@underpin/ui/button"
import { Checkbox } from "@underpin/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@underpin/ui/select"
import { keyBy } from "@underpin/utils"
import { useId } from "react"
import { getAppPermission, KEY_PERMISSIONS } from "~/lib/app-permissions"
import { getDomainsQuery } from "~/lib/domain-queries"
import { getKeyLimitLabel } from "~/lib/domains"
import { getDomainOptions } from "~/lib/links"
import { useWorkspaces } from "~/lib/workspaces"

const ALL_DOMAINS = "all"

interface PermissionsProps {
  grant: WorkspaceGrant
  canManage: boolean
  forApp: boolean
  onChange: (grant: WorkspaceGrant) => void
}

function Permissions({ grant, canManage, forApp, onChange }: PermissionsProps) {
  const { workspaceId, domainId, scopes } = grant
  const domains = useQuery({ ...getDomainsQuery(workspaceId), enabled: !forApp })
  const choices = domains.data ?? []
  const options = {
    [ALL_DOMAINS]: "All domains",
    ...getDomainOptions(choices),
    ...(domainId ? { [domainId]: getKeyLimitLabel(domainId, choices) } : {}),
  }

  return (
    <div className="flex flex-col gap-2 pb-3 pl-6">
      <div className={forApp ? "grid" : "grid gap-x-2 sm:grid-cols-2"}>
        {(forApp ? APP_SCOPES : API_KEY_SCOPES).map(scope => (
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
            {forApp ? getAppPermission(scope) : KEY_PERMISSIONS[scope]}
            {scope === "domains:write" && !canManage && scopes.includes(scope) && " (inactive)"}
          </label>
        ))}
      </div>
      {!scopes.length && <p className="text-danger-ink text-sm">Choose at least one permission.</p>}
      {!forApp && (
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
              <SelectItem key={id} value={id}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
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
                    checked
                      ? [
                          ...others,
                          original ?? {
                            workspaceId: id,
                            domainId: null,
                            scopes: forApp ? [...APP_READ_SCOPES] : ["links:read"],
                          },
                        ]
                      : others,
                  )
                }}
              />
              <span className="wrap-anywhere font-medium">{name}</span>
              {name.toLowerCase() !== slug && (
                <span className="truncate text-ink-muted">{slug}</span>
              )}
            </label>
            {selected && (
              <Permissions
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
