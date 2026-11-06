import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "@dirstack/ui/combobox"
import { Field, useFieldContext } from "@dirstack/ui/form"
import { getErrorMessage } from "@dirstack/utils"
import { useMutation, useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { toast } from "sonner"
import { PlusIcon } from "~/web/components/icons"
import { orpc } from "~/web/lib/api"
import { tagsQuery, useInvalidateLinks } from "~/web/lib/link-queries"

interface TagOption {
  id: string
  name: string
}

interface TagFieldProps {
  workspaceId: string
}

// Marks the option that creates a tag from the typed text.
const NEW_TAG_ID = "new"

/** Picks a link's tags. Typing a name that does not exist offers to create that tag. */
export function TagField({ workspaceId }: TagFieldProps) {
  const field = useFieldContext<string[]>()
  const invalidate = useInvalidateLinks()
  const tags = useQuery(tagsQuery(workspaceId)).data ?? []
  const createTag = useMutation(orpc.tags.create.mutationOptions())
  const [query, setQuery] = useState("")

  const name = query.trim()
  const canCreate = name.length > 0 && !tags.some(tag => tag.name === name)
  const options: TagOption[] = canCreate ? [...tags, { id: NEW_TAG_ID, name }] : tags
  const selected = tags.filter(tag => field.state.value.includes(tag.id))

  async function handleChange(next: TagOption[]) {
    const tagIds = next.filter(tag => tag.id !== NEW_TAG_ID).map(tag => tag.id)

    setQuery("")

    if (next.length === tagIds.length) {
      field.handleChange(tagIds)
      return
    }

    try {
      const tag = await createTag.mutateAsync({ workspaceId, name })

      await invalidate()
      field.handleChange([...tagIds, tag.id])
    } catch (error) {
      toast.error(getErrorMessage(error))
      setQuery(name)
    }
  }

  return (
    <Field label="Tags">
      {({ onBlur, ...control }) => (
        <Combobox
          multiple
          items={options}
          value={selected}
          inputValue={query}
          itemToStringLabel={(tag: TagOption) => tag.name}
          isItemEqualToValue={(option: TagOption, value: TagOption) => option.id === value.id}
          onInputValueChange={setQuery}
          onValueChange={next => void handleChange(next)}
          onOpenChange={open => !open && onBlur()}
        >
          <ComboboxTrigger {...control}>
            {selected.length > 0 ? (
              <span className="truncate">{selected.map(tag => tag.name).join(", ")}</span>
            ) : (
              <span className="text-ink-muted">No tags</span>
            )}
          </ComboboxTrigger>

          <ComboboxContent>
            <div className="border-b p-1">
              <ComboboxInput
                placeholder="Find or create a tag"
                aria-label="Find or create a tag"
                maxLength={50}
              />
            </div>

            <ComboboxEmpty>Type a name to create the first tag.</ComboboxEmpty>

            <ComboboxList className="max-h-56">
              {(tag: TagOption) => (
                <ComboboxItem
                  key={tag.id}
                  value={tag}
                  prefix={tag.id === NEW_TAG_ID ? <PlusIcon /> : undefined}
                >
                  {tag.id === NEW_TAG_ID ? `Create “${tag.name}”` : tag.name}
                </ComboboxItem>
              )}
            </ComboboxList>
          </ComboboxContent>
        </Combobox>
      )}
    </Field>
  )
}
