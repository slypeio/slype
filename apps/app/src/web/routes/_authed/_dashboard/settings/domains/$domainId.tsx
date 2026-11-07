import { Badge } from "@dirstack/ui/badge"
import { Button } from "@dirstack/ui/button"
import { Callout, CalloutText } from "@dirstack/ui/callout"
import { Card, CardFooter, CardHeader, CardPanel } from "@dirstack/ui/card"
import { Form } from "@dirstack/ui/form"
import { FormSection } from "@dirstack/ui/form-section"
import { Heading } from "@dirstack/ui/heading"
import { InlineAction } from "@dirstack/ui/inline-action"
import { getErrorMessage } from "@dirstack/utils"
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, type ErrorComponentProps, Link } from "@tanstack/react-router"
import { optionalDomainUrlSchema } from "@wend/core/domain"
import { hasRole } from "@wend/core/members"
import { useState } from "react"
import { toast } from "sonner"
import { z } from "zod"
import { submit, useAppForm } from "~/web/components/form"
import { ArrowLeftIcon } from "~/web/components/icons"
import { NotFound } from "~/web/components/layout/not-found"
import { RouterError } from "~/web/components/layout/router-error"
import { DeleteDomainButton } from "~/web/components/settings/delete-domain-dialog"
import { DnsRecord } from "~/web/components/settings/dns-record"
import { orpc } from "~/web/lib/api"
import { getDomainsQuery } from "~/web/lib/domain-queries"
import { type DomainCheck, findCheckMessage, getDomainStatus } from "~/web/lib/domains"
import { isRecordMissing } from "~/web/lib/errors"
import { useActiveWorkspace } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/settings/domains/$domainId")({
  component: DomainPage,
  errorComponent: DomainError,
})

/** A domain that was deleted, or an ID that could never name one, is a missing page. */
function DomainError(props: ErrorComponentProps) {
  return isRecordMissing(props.error) ? <NotFound /> : <RouterError {...props} />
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
      queryClient.invalidateQueries({ queryKey: getDomainsQuery(workspace.id).queryKey }),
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
              : "Publish this TXT record at your DNS provider, then check it. Wend also checks every hour."
          }
        />

        <DnsRecord record={domain.record} />

        {checkMessage && (
          <Callout tone="warning" live="polite">
            <CalloutText>{checkMessage}</CalloutText>
          </Callout>
        )}

        <p className="text-copy text-ink-muted">
          {isVerified ? "Point" : "Once it is verified, point"} {domain.hostname} at your server
          with an A, AAAA or CNAME record.
        </p>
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

function DomainPage() {
  const { domain, workspace } = useDomain()
  const status = getDomainStatus(domain)

  return (
    <>
      <header className="flex flex-col items-start gap-2">
        <InlineAction render={<Link to="/settings/domains" />} className="text-ink-muted text-xs">
          <ArrowLeftIcon className="size-3.5" />
          Domains
        </InlineAction>

        <div className="flex max-w-full items-center gap-2">
          <Heading size="h5" as="h2" className="truncate">
            {domain.hostname}
          </Heading>
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>
      </header>

      {domain.isDnsLost && (
        <Callout tone="danger">
          <CalloutText>
            Wend can no longer find this domain's TXT record, so its links have stopped. Publish the
            record again and the domain returns with its links intact.
          </CalloutText>
        </Callout>
      )}

      <VerificationCard />

      {/* The key refills the form when another tab or a refetch changes the saved values. */}
      <RedirectsCard key={`${domain.rootUrl}|${domain.notFoundUrl}`} />

      {hasRole(workspace.role, "admin") && (
        <Card danger>
          <CardPanel className="flex flex-wrap items-center justify-between gap-3">
            <CardHeader
              size="panel"
              className="w-auto min-w-0 flex-1 basis-64"
              title="Delete domain"
              description="This deletes its links, their clicks and the API keys limited to it."
            />
            <DeleteDomainButton domain={domain} />
          </CardPanel>
        </Card>
      )}
    </>
  )
}
