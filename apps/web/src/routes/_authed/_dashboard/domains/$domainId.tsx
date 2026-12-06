import { optionalDomainUrlSchema } from "@slype/core/domain"
import { hasRole } from "@slype/core/members"
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import {
  createFileRoute,
  type ErrorComponentProps,
  Link,
  useNavigate,
} from "@tanstack/react-router"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { Callout, CalloutText } from "@underpin/ui/callout"
import { Card, CardFooter, CardHeader, CardPanel } from "@underpin/ui/card"
import { DangerRow } from "@underpin/ui/danger-row"
import { DangerZoneCard } from "@underpin/ui/danger-zone-card"
import { Form } from "@underpin/ui/form"
import { FormSection } from "@underpin/ui/form-section"
import { ActionsMenu, MenuItem, MenuSeparator } from "@underpin/ui/menu"
import { Page } from "@underpin/ui/page"
import {
  BackLink,
  SectionHeader,
  SectionHeaderActions,
  SectionHeaderBack,
  SectionHeaderBody,
  SectionHeaderTitle,
} from "@underpin/ui/section-header"
import { Skeleton } from "@underpin/ui/skeleton"
import { getErrorMessage } from "@underpin/utils"
import { Suspense, useState } from "react"
import { toast } from "sonner"
import { z } from "zod"
import { DnsRecord } from "~/components/domains/dns-record"
import { submit, useAppForm } from "~/components/form"
import { ChartIcon, DeleteIcon } from "~/components/icons"
import { NotFoundPage, RouterError } from "~/components/layout/router-error"
import { orpc } from "~/lib/api"
import { getApiKeysQuery } from "~/lib/api-key-queries"
import { invalidateDomainLists } from "~/lib/domain-queries"
import {
  type DomainCheck,
  findCheckMessage,
  getDomainStatus,
  getRoutingStatus,
} from "~/lib/domains"
import { isRecordMissing } from "~/lib/errors"
import { formatLinkCount } from "~/lib/links"
import { findActiveWorkspace, useActiveWorkspace } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/domains/$domainId")({
  // Not awaited, so a click navigates at once and the page reads the warm cache.
  loader: ({ context: { queryClient }, params: { domainId } }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace) {
      void queryClient.prefetchQuery(
        orpc.domains.get.queryOptions({ input: { workspaceId: workspace.id, domainId } }),
      )
    }
  },
  component: DomainPage,
  errorComponent: DomainError,
})

/** A domain that was deleted, or an ID that could never name one, is a missing page. */
function DomainError(props: ErrorComponentProps) {
  return isRecordMissing(props.error) ? <NotFoundPage /> : <RouterError {...props} />
}

const domainUrlsSchema = z.object({
  rootUrl: optionalDomainUrlSchema,
  notFoundUrl: optionalDomainUrlSchema,
})

const ADMIN_ONLY_REASON = "Only admins can change a domain."

function useDomain() {
  const workspace = useActiveWorkspace()
  const { domainId } = Route.useParams()
  const options = orpc.domains.get.queryOptions({
    input: { workspaceId: workspace.id, domainId },
  })
  const { data: domain } = useSuspenseQuery(options)
  const queryClient = useQueryClient()

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: options.queryKey }),
      invalidateDomainLists(queryClient, workspace.id),
    ])
  }

  return { domain, refresh, workspace }
}

function VerificationCard() {
  const { domain, refresh, workspace } = useDomain()
  const verify = useMutation(orpc.domains.verify.mutationOptions())
  const [check, setCheck] = useState<DomainCheck>()
  const canManage = hasRole(workspace.role, "admin")
  const isVerified = domain.verificationStatus === "verified"
  const checkMessage = check && !isVerified ? findCheckMessage(check) : undefined

  function handleVerify() {
    verify.mutate(
      { workspaceId: workspace.id, domainId: domain.id },
      {
        onSuccess: async result => {
          setCheck(result.check)
          await refresh()
        },
        onError: error => toast.error(getErrorMessage(error)),
      },
    )
  }

  return (
    <Card>
      <CardPanel className="flex flex-col gap-4">
        <CardHeader
          size="panel"
          title={isVerified ? "DNS record" : "Prove this domain is yours"}
          description={
            isVerified
              ? "Leave this record in place. If two hourly checks can't find it, the domain's links stop."
              : "Publish this TXT record at your DNS provider, then check it. Slype also checks every hour."
          }
        />

        <DnsRecord record={domain.record} />

        {checkMessage && (
          <Callout tone="warning" live="polite">
            <CalloutText>{checkMessage}</CalloutText>
          </Callout>
        )}

        {!domain.routing && (
          <p className="text-copy text-ink-muted">
            {isVerified ? "Point" : "Once it is verified, point"} {domain.hostname} at your server
            with an A, AAAA or CNAME record.
          </p>
        )}
      </CardPanel>

      {canManage && !isVerified && (
        <CardFooter>
          <Button isPending={verify.isPending} onClick={handleVerify}>
            Check DNS
          </Button>
        </CardFooter>
      )}
    </Card>
  )
}

/** The record that sends the domain's traffic to Slype, on an instance with a fixed target. */
function RoutingCard() {
  const { domain, refresh, workspace } = useDomain()
  const verify = useMutation(orpc.domains.verify.mutationOptions())
  const canManage = hasRole(workspace.role, "admin")

  if (!domain.routing) {
    return null
  }

  const { record, status, detail } = domain.routing
  const isVerified = domain.verificationStatus === "verified"
  const badge = getRoutingStatus(status)

  function handleCheck() {
    verify.mutate(
      { workspaceId: workspace.id, domainId: domain.id },
      { onSuccess: refresh, onError: error => toast.error(getErrorMessage(error)) },
    )
  }

  return (
    <Card>
      <CardPanel className="flex flex-col gap-4">
        <CardHeader
          size="panel"
          title="Point the domain at Slype"
          actions={<Badge tone={badge.tone}>{badge.label}</Badge>}
          description={
            isVerified
              ? "Add this CNAME record at your DNS provider. Links start working once the certificate is ready."
              : "Once the domain is verified, add this CNAME record at your DNS provider."
          }
        />

        <DnsRecord record={record} />

        {detail && status !== "verified" && (
          <Callout tone="warning" live="polite">
            <CalloutText>{detail}</CalloutText>
          </Callout>
        )}
      </CardPanel>

      {canManage && isVerified && status !== "verified" && (
        <CardFooter>
          <Button isPending={verify.isPending} onClick={handleCheck}>
            Check status
          </Button>
        </CardFooter>
      )}
    </Card>
  )
}

function RedirectsCard() {
  const { domain, refresh, workspace } = useDomain()
  const update = useMutation(orpc.domains.update.mutationOptions())
  const canManage = hasRole(workspace.role, "admin")
  const disabledReason = canManage ? undefined : ADMIN_ONLY_REASON

  const form = useAppForm({
    defaultValues: { rootUrl: domain.rootUrl ?? "", notFoundUrl: domain.notFoundUrl ?? "" },
    validators: { onDynamic: domainUrlsSchema },
    onSubmit: ({ value, formApi }) => {
      return submit(formApi, async () => {
        await update.mutateAsync({
          workspaceId: workspace.id,
          domainId: domain.id,
          ...domainUrlsSchema.parse(value),
        })

        await refresh()
        toast.success("Domain saved")
      })
    },
  })

  return (
    <Card>
      <FormSection
        render={<Form form={form} />}
        title="Redirects"
        description="Where visitors go when no link answers."
        footer={canManage && <form.SubmitButton>Save domain</form.SubmitButton>}
      >
        <form.AppField name="rootUrl">
          {field => (
            <field.TextField
              layout="rows"
              label="Root URL"
              description={`Opens for ${domain.hostname} with no path.`}
              type="url"
              placeholder="https://acme.com"
              disabledReason={disabledReason}
            />
          )}
        </form.AppField>

        <form.AppField name="notFoundUrl">
          {field => (
            <field.TextField
              layout="rows"
              label="404 URL"
              description="Opens for a slug that doesn't exist."
              type="url"
              placeholder="https://acme.com/404"
              disabledReason={disabledReason}
            />
          )}
        </form.AppField>

        <form.FormError className="my-4" />
      </FormSection>
    </Card>
  )
}

interface DeleteDomainCardProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Asks for the hostname, because the delete takes the domain's links with it. */
function DeleteDomainCard({ open, onOpenChange }: DeleteDomainCardProps) {
  const { domain, workspace } = useDomain()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const remove = useMutation(orpc.domains.delete.mutationOptions())
  // The server checks the typed hostname again, so it travels with the delete.
  const [typedHostname, setTypedHostname] = useState("")

  async function deleteDomain() {
    await remove.mutateAsync({
      workspaceId: workspace.id,
      domainId: domain.id,
      confirmHostname: typedHostname,
    })

    // The delete also removes the API keys limited to this domain.
    await Promise.all([
      invalidateDomainLists(queryClient, workspace.id),
      queryClient.invalidateQueries({ queryKey: getApiKeysQuery(workspace.id).queryKey }),
    ])
    toast.success("Domain deleted")
    await navigate({ to: "/domains" })
  }

  return (
    <DangerZoneCard>
      <DangerRow
        label="Delete domain"
        description="Deletes the domain with its links and their clicks."
        trigger="Delete domain…"
        title={`Delete ${domain.hostname}?`}
        confirmDescription={`This deletes ${domain.hostname}, its ${formatLinkCount(domain.linkCount)}, all of its clicks and any API keys limited to it.`}
        action="Delete domain"
        confirm={{ text: domain.hostname, match: "loose", onTextChange: setTypedHostname }}
        open={open}
        onOpenChange={onOpenChange}
        onConfirm={deleteDomain}
        onError={error => toast.error(getErrorMessage(error))}
      />
    </DangerZoneCard>
  )
}

function DomainPage() {
  return (
    <Page width="narrow" className="mx-auto">
      <Suspense fallback={<Skeleton className="h-48 rounded-lg" />}>
        <DomainDetails />
      </Suspense>
    </Page>
  )
}

function DomainDetails() {
  const { domain, workspace } = useDomain()
  const status = getDomainStatus(domain)
  const canManage = hasRole(workspace.role, "admin")
  const [isDeleting, setIsDeleting] = useState(false)

  return (
    <>
      {/* Composed by hand, so the status badge sits beside the hostname. */}
      <SectionHeader size="page" wrap={false}>
        <SectionHeaderBody>
          <SectionHeaderBack>
            <BackLink render={<Link to="/domains" />}>Domains</BackLink>
          </SectionHeaderBack>

          <SectionHeaderTitle as="h1" className="flex min-w-0 items-center gap-2">
            <span className="truncate">{domain.hostname}</span>
            <Badge tone={status.tone}>{status.label}</Badge>
          </SectionHeaderTitle>
        </SectionHeaderBody>

        <SectionHeaderActions>
          <ActionsMenu label={`Actions for ${domain.hostname}`} placement="page">
            <MenuItem
              render={<Link to="/domains/$domainId/stats" params={{ domainId: domain.id }} />}
            >
              <ChartIcon />
              View stats
            </MenuItem>

            {canManage && (
              <>
                <MenuSeparator />
                <MenuItem danger onClick={() => setIsDeleting(true)}>
                  <DeleteIcon />
                  Delete domain…
                </MenuItem>
              </>
            )}
          </ActionsMenu>
        </SectionHeaderActions>
      </SectionHeader>

      {domain.isDnsLost && (
        <Callout tone="danger">
          <CalloutText>
            Slype can no longer find this domain's TXT record, so its links have stopped. Publish
            the record again and the domain returns with its links intact.
          </CalloutText>
        </Callout>
      )}

      <VerificationCard />

      <RoutingCard />

      {/* The key refills the form when another tab or a refetch changes the saved values. */}
      <RedirectsCard key={`${domain.rootUrl}|${domain.notFoundUrl}`} />

      {canManage && <DeleteDomainCard open={isDeleting} onOpenChange={setIsDeleting} />}
    </>
  )
}
