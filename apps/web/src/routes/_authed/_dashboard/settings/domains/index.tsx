import { useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { SectionHeader } from "@underpin/ui/section-header"
import { TableMessage } from "@underpin/ui/table"
import { getErrorMessage } from "@underpin/utils"
import { hasRole } from "@wend/core/members"
import { useState } from "react"
import { GlobeIcon, PlusIcon, RefreshIcon } from "~/components/icons"
import { DomainTable } from "~/components/settings/domain-table"
import { NewDomainDialog } from "~/components/settings/new-domain-dialog"
import { getDomainsQuery } from "~/lib/domain-queries"
import { findActiveWorkspace, useActiveWorkspace } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/settings/domains/")({
  // Not awaited, so a click navigates at once and the page reads the warm cache.
  loader: ({ context: { queryClient } }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace) {
      void queryClient.prefetchQuery(getDomainsQuery(workspace.id))
    }
  },
  component: DomainsPage,
})

function DomainsPage() {
  const workspace = useActiveWorkspace()
  const domains = useQuery(getDomainsQuery(workspace.id))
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
        actions={!!domains.data?.length && newDomainButton}
      />

      <DomainTable
        domains={domains.data}
        loading={domains.isPending}
        message={
          domains.isError ? (
            <TableMessage
              kind="error"
              title="Domains did not load"
              description={getErrorMessage(domains.error)}
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  prefix={<RefreshIcon />}
                  onClick={() => void domains.refetch()}
                >
                  Try again
                </Button>
              }
            />
          ) : (
            <TableMessage
              kind="empty"
              icon={<GlobeIcon />}
              title="No domains yet"
              description="Connect a domain to start serving short links from it."
              action={newDomainButton}
            />
          )
        }
      />

      <NewDomainDialog open={isDialogOpen} onOpenChange={setIsDialogOpen} />
    </>
  )
}
