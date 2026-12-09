import { LINK_NOTES_MAX_LENGTH } from "@slype/core/links"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Callout, CalloutText } from "@underpin/ui/callout"
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  useDialogValue,
} from "@underpin/ui/dialog"
import { Form } from "@underpin/ui/form"
import { toast } from "sonner"
import { setFieldError, submit, useAppForm } from "~/components/form"
import { TagField } from "~/components/links/tag-field"
import { orpc } from "~/lib/api"
import { isConflict } from "~/lib/errors"
import { getTagsQuery, useInvalidateLinks, useRefreshStaleRows } from "~/lib/link-queries"
import {
  type DomainChoice,
  editLinkFormSchema,
  findLinkStatusNote,
  getDefaultDomainId,
  getDomainOptions,
  getKnownTagIds,
  getLinkFormValues,
  getLinkLabel,
  getLinkLimits,
  getLinkUpdateInput,
  getNewLinkInput,
  getShortUrl,
  isDomainPending,
  type LinkItem,
  newLinkFormSchema,
} from "~/lib/links"
import { formatExactCount } from "~/lib/stats"

/**
 * Resolves to whether the browser put the text on the clipboard. Over plain HTTP, which a
 * self-hosted install may serve, the clipboard API does not exist at all.
 */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/**
 * Puts a new link's short URL on the clipboard, since sharing it is why it was made. Safari can
 * refuse a copy that waited on the network, so the toast then offers a copy by hand.
 */
async function announceNewLink(link: Pick<LinkItem, "hostname" | "slug">) {
  const url = getShortUrl(link)
  const description = getLinkLabel(link)

  if (await copyText(url)) {
    toast.success("Link created and copied", { description })
    return
  }

  toast.success("Link created", {
    description,
    action: {
      label: "Copy",
      onClick: async () => {
        if (await copyText(url)) {
          toast.success("Link copied", { description })
        } else {
          toast.error("Could not copy the link", { description })
        }
      },
    },
  })
}

interface LinkFormProps {
  workspaceId: string
  domains: DomainChoice[]
  /** The link to edit. Left out, the form creates one. */
  link?: LinkItem
  /** The domain the list is filtered to, which a new link starts on. */
  filteredDomainId?: string
  onClose: () => void
}

/** The fields of a new or existing link. The form is a child of the popup, so it opens fresh. */
function LinkForm({ workspaceId, domains, link, filteredDomainId, onClose }: LinkFormProps) {
  const invalidate = useInvalidateLinks()
  const refreshStaleRows = useRefreshStaleRows()
  const tags = useQuery(getTagsQuery(workspaceId)).data
  const create = useMutation(orpc.links.create.mutationOptions())
  const update = useMutation(orpc.links.update.mutationOptions())
  const schema = link ? editLinkFormSchema : newLinkFormSchema
  const limits = link && getLinkLimits(link)
  const statusNote = link && findLinkStatusNote(link.status)

  const form = useAppForm({
    defaultValues: link
      ? getLinkFormValues(link)
      : {
          domainId: getDefaultDomainId(domains, filteredDomainId),
          slug: "",
          destination: "",
          notes: "",
          tagIds: [] as string[],
        },
    validators: { onDynamic: schema },
    onSubmit: ({ value, formApi }) => {
      return submit(formApi, async () => {
        const parsed = schema.parse(value)
        const values = { ...parsed, tagIds: getKnownTagIds(parsed.tagIds, tags) }
        let created: Pick<LinkItem, "hostname" | "slug"> | undefined

        try {
          if (link) {
            await update.mutateAsync({ workspaceId, ...getLinkUpdateInput(link, values) })
          } else {
            created = await create.mutateAsync({ workspaceId, ...getNewLinkInput(values) })
          }
        } catch (error) {
          // A tag or the link itself changed elsewhere, so the next try needs the current rows.
          await refreshStaleRows(error)

          if (!isConflict(error)) {
            throw error
          }

          setFieldError(formApi, "slug", "That slug is taken on this domain.")
          return
        }

        await invalidate()
        onClose()

        if (created) {
          await announceNewLink(created)
        } else {
          toast.success("Link saved")
        }
      })
    },
  })

  return (
    <Form form={form} className="contents">
      <DialogBody>
        <DialogHeader title={link ? "Edit link" : "New link"} />

        {statusNote && (
          <Callout tone="warning">
            <CalloutText>
              This link is archived. {statusNote} Restore it to redirect again.
            </CalloutText>
          </Callout>
        )}

        <form.AppField name="destination">
          {field => (
            <field.TextField
              label="Destination"
              isRequired
              type="url"
              inputMode="url"
              autoComplete="off"
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- The user just opened this dialog to type here.
              autoFocus={!link}
              placeholder="https://acme.com/pricing"
            />
          )}
        </form.AppField>

        <div className="grid gap-4 sm:grid-cols-2">
          <form.Subscribe selector={state => state.values.domainId}>
            {domainId => (
              <form.AppField name="domainId">
                {field => (
                  <field.SelectField
                    label="Domain"
                    isRequired
                    items={getDomainOptions(domains, link)}
                    disabledReason={link && "A link cannot move to another domain."}
                    description={
                      isDomainPending(domains, domainId)
                        ? "This domain is not verified, so its links do not redirect yet."
                        : undefined
                    }
                  />
                )}
              </form.AppField>
            )}
          </form.Subscribe>

          <form.AppField name="slug">
            {field => (
              <field.TextField
                label="Slug"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={255}
                placeholder={link ? undefined : "Generated if left empty"}
                disabledReason={limits?.slug}
                description={
                  link && !limits?.slug ? "A new slug stops the old URL working." : undefined
                }
              />
            )}
          </form.AppField>
        </div>

        <form.AppField name="tagIds">{() => <TagField workspaceId={workspaceId} />}</form.AppField>

        <form.AppField name="notes">
          {field => (
            <field.TextareaField
              label="Notes"
              rows={3}
              counter={{ limit: LINK_NOTES_MAX_LENGTH, format: formatExactCount }}
            />
          )}
        </form.AppField>

        <form.FormError />
      </DialogBody>

      <DialogFooter>
        <DialogClose>Cancel</DialogClose>
        <form.SubmitButton>{link ? "Save link" : "Create link"}</form.SubmitButton>
      </DialogFooter>
    </Form>
  )
}

interface LinkDialogProps extends Omit<LinkFormProps, "link"> {
  /** What the dialog is open for. An object with no link is a new link, and null closes it. */
  target: { link?: LinkItem } | null
}

/** New link and Edit link. A phone shows this as a bottom sheet. */
export function LinkDialog({ target, onClose, ...form }: LinkDialogProps) {
  // The link stays in the form through the closing animation.
  const shown = useDialogValue(target)

  return (
    <Dialog open={target !== null} onOpenChange={next => !next && onClose()}>
      <DialogContent>
        <LinkForm {...form} link={shown?.link} onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}
