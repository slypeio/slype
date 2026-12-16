import { iconTileClasses } from "@underpin/ui/classes"
import { KeyIcon } from "@underpin/ui/icons"
import { TableIdentityCell, TableMessage } from "@underpin/ui/table"
import { cn } from "@underpin/ui/variants"
import { getErrorMessage } from "@underpin/utils"
import type { PersonalKey } from "~/lib/api-key-queries"

type KeyIdentity = Pick<PersonalKey, "name" | "prefix">

export function ApiKeyLabel({ name, prefix }: KeyIdentity) {
  return (
    <>
      <strong>{name}</strong>
      {prefix && (
        <>
          {" "}
          (<code>{prefix}…</code>)
        </>
      )}
    </>
  )
}

interface ApiKeyCellProps extends KeyIdentity {
  domain?: string
}

export function ApiKeyCell({ name, prefix, domain }: ApiKeyCellProps) {
  return (
    <TableIdentityCell
      className="gap-2 @max-2xl:gap-0"
      leading={
        <span className={cn(iconTileClasses, "size-7 rounded-md @max-2xl:hidden [&_svg]:size-4")}>
          <KeyIcon />
        </span>
      }
      title={name}
      detail={
        <>
          {prefix ? <code>{prefix}…</code> : "Prefix unavailable"}
          {domain && ` · ${domain}`}
        </>
      }
    />
  )
}

interface ApiKeyTableMessageProps {
  error: unknown
  onRetry: () => void
  emptyDescription: string
}

export function ApiKeyTableMessage({ error, onRetry, emptyDescription }: ApiKeyTableMessageProps) {
  if (error) {
    return (
      <TableMessage
        kind="error"
        title="API keys did not load"
        description={getErrorMessage(error)}
        onRetry={onRetry}
      />
    )
  }

  return (
    <TableMessage
      kind="empty"
      icon={<KeyIcon />}
      title="No API keys yet"
      description={emptyDescription}
    />
  )
}
