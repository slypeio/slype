import { Badge } from "@dirstack/ui/badge"
import { Button } from "@dirstack/ui/button"
import { Card } from "@dirstack/ui/card"
import { EmptyState } from "@dirstack/ui/empty-state"
import { SectionHeader } from "@dirstack/ui/section-header"
import { formatNumber } from "@dirstack/utils"
import { useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { useState } from "react"
import { hasRole } from "~/shared/members"
import { GlobeIcon, PlusIcon } from "~/web/components/icons"
import { NewDomainDialog } from "~/web/components/settings/new-domain-dialog"
import { getDomainsQuery } from "~/web/lib/domain-queries"
import { getDomainStatus } from "~/web/lib/domains"
import { useActiveWorkspace } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/settings/domains/")({
  component: DomainsPage,
})

function DomainsPage() {
  const workspace = useActiveWorkspace()
  const { data: domains } = useSuspenseQuery(getDomainsQuery(workspace.id))
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const canManage = hasRole(workspace.role, "admin")

  const newDomainButton = canManage && (
    <Button variant="secondary" prefix={<PlusIcon />} onClick={() => setIsDialogOpen(true)}>
      New domain…
    </Button>
  )

  return (
    <>
      <SectionHeader
        size="card"
        title="Domains"
        description="Each domain serves its own links, once DNS proves it is yours."
        actions={domains.length > 0 && newDomainButton}
      />

      {domains.length === 0 ? (
        <Card>
          <EmptyState
            icon={<GlobeIcon />}
            title="No domains yet"
            description="Connect a domain to start serving short links from it."
            action={newDomainButton}
          />
        </Card>
      ) : (
        <Card divided>
          {domains.map(domain => {
            const status = getDomainStatus(domain)

            return (
              <Link
                key={domain.id}
                to="/settings/domains/$domainId"
                params={{ domainId: domain.id }}
                className="flex items-center gap-3 px-4 py-3 hover:bg-fill-subtle md:px-5"
              >
                <span className="min-w-0 flex-1 truncate font-medium text-sm">
                  {domain.hostname}
                </span>
                <span className="text-ink-muted text-xs tabular-nums max-sm:hidden">
                  {domain.linkCount === 1 ? "1 link" : `${formatNumber(domain.linkCount)} links`}
                </span>
                <Badge tone={status.tone}>{status.label}</Badge>
              </Link>
            )
          })}
        </Card>
      )}

      <NewDomainDialog open={isDialogOpen} onOpenChange={setIsDialogOpen} />
    </>
  )
}
