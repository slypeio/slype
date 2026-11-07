import { Badge } from "@dirstack/ui/badge"
import { Button } from "@dirstack/ui/button"
import { Card } from "@dirstack/ui/card"
import { EmptyState } from "@dirstack/ui/empty-state"
import { SectionHeader } from "@dirstack/ui/section-header"
import { Skeleton } from "@dirstack/ui/skeleton"
import { cn } from "@dirstack/ui/variants"
import { useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { hasRole } from "@wend/core/members"
import { Suspense, useState } from "react"
import { ChartIcon, GlobeIcon, PlusIcon } from "~/web/components/icons"
import { ListRowText, ListSkeleton, ListTile } from "~/web/components/list-row"
import { NewDomainDialog } from "~/web/components/settings/new-domain-dialog"
import { ZonedTime } from "~/web/components/zoned-time"
import { getDomainsQuery } from "~/web/lib/domain-queries"
import { getDomainStatus } from "~/web/lib/domains"
import { formatLinkCount } from "~/web/lib/links"
import { listRowClasses, listRowHoverClasses } from "~/web/lib/list-row"
import { findActiveWorkspace, useActiveWorkspace } from "~/web/lib/workspaces"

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

const TITLE = "Domains"
const DESCRIPTION = "Each domain serves its own links, once DNS proves it is yours."

function DomainsSkeleton() {
  return (
    <>
      <SectionHeader size="card" title={TITLE} description={DESCRIPTION} />

      <ListSkeleton
        rows={3}
        label="Loading domains"
        detailClassName="w-28"
        trailing={
          <>
            <Skeleton className="h-5 w-16 shrink-0" />
            <Skeleton className="size-7 shrink-0 pointer-coarse:size-10" />
          </>
        }
      />
    </>
  )
}

function DomainsPage() {
  return (
    <Suspense fallback={<DomainsSkeleton />}>
      <DomainsList />
    </Suspense>
  )
}

function DomainsList() {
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
        title={TITLE}
        description={DESCRIPTION}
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
              <div key={domain.id} className={cn(listRowClasses, listRowHoverClasses, "relative")}>
                <ListTile>
                  <GlobeIcon />
                </ListTile>

                <ListRowText
                  title={
                    // The link covers the row, and the stats link below sits above it.
                    <Link
                      to="/settings/domains/$domainId"
                      params={{ domainId: domain.id }}
                      className="after:absolute after:inset-0"
                    >
                      {domain.hostname}
                    </Link>
                  }
                  detail={
                    <>
                      {formatLinkCount(domain.linkCount)} ·{" "}
                      {/* Above the link that covers the row, so its hover reaches it. */}
                      <ZonedTime date={domain.createdAt} className="relative z-1" />
                    </>
                  }
                />

                <Badge tone={status.tone} className="shrink-0">
                  {status.label}
                </Badge>

                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Stats for ${domain.hostname}`}
                  prefix={<ChartIcon />}
                  className="relative z-1 shrink-0 pointer-coarse:size-10"
                  render={<Link to="/domains/$domainId/stats" params={{ domainId: domain.id }} />}
                />
              </div>
            )
          })}
        </Card>
      )}

      <NewDomainDialog open={isDialogOpen} onOpenChange={setIsDialogOpen} />
    </>
  )
}
