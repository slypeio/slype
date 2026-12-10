import { useMutation, useQuery } from "@tanstack/react-query"
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxCreateItem,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
} from "@underpin/ui/combobox"
import {
  type ComboboxCreateOption,
  findComboboxCreateOption,
  isComboboxCreateOption,
  splitComboboxCreateValue,
  withComboboxCreateLabel,
} from "@underpin/ui/combobox-create"
import { Field, useFieldContext } from "@underpin/ui/form"
import { getErrorMessage } from "@underpin/utils"
import { useState } from "react"
import { toast } from "sonner"
import { TagDot } from "~/components/tag-badge"
import { orpc } from "~/lib/api"
import { getTagsQuery, useInvalidateLinks } from "~/lib/link-queries"
import type { TagItem } from "~/lib/links"

type TagOption = Pick<TagItem, "id" | "name" | "color">

type TagChoice = TagOption | ComboboxCreateOption

interface TagFieldProps {
  workspaceId: string
}

const getTagLabel = withComboboxCreateLabel((tag: TagOption) => tag.name)

/** Picks a link's tags as chips. A name that does not exist yet, typed or pasted, creates that tag. */
export function TagField({ workspaceId }: TagFieldProps) {
  const field = useFieldContext<string[]>()
  const invalidate = useInvalidateLinks()
  const tags = useQuery(getTagsQuery(workspaceId)).data ?? []
  const createTag = useMutation(orpc.tags.create.mutationOptions())
  const [query, setQuery] = useState("")

  const create = findComboboxCreateOption(
    query,
    tags.map(tag => tag.name),
  )
  const options: TagChoice[] = create ? [...tags, create] : tags
  const selected = tags.filter(tag => field.state.value.includes(tag.id))

  async function handleChange(next: TagChoice[]) {
    const { items, create: names } = splitComboboxCreateValue(next)
    const tagIds = items.map(tag => tag.id)
    const createdIds: string[] = []

    setQuery("")
    field.handleChange(tagIds)

    // One at a time, so the tags already created stay picked when a later one fails.
    for (const name of names) {
      try {
        const tag = await createTag.mutateAsync({ workspaceId, name })

        createdIds.push(tag.id)
      } catch (error) {
        toast.error(getErrorMessage(error))
        setQuery(name)
        break
      }
    }

    if (createdIds.length > 0) {
      await invalidate()
      // Read again after the awaits, so a tag picked or removed meanwhile stays as it is.
      field.handleChange([...field.state.value, ...createdIds])
    }
  }

  return (
    <Field label="Tags">
      {({ onBlur, ...control }) => (
        <Combobox
          multiple
          autoHighlight
          items={options}
          value={selected}
          inputValue={query}
          itemToStringLabel={getTagLabel}
          isItemEqualToValue={(option: TagChoice, value: TagChoice) =>
            isComboboxCreateOption(option) || isComboboxCreateOption(value)
              ? option === value
              : option.id === value.id
          }
          onInputValueChange={setQuery}
          onValueChange={next => void handleChange(next)}
          onOpenChange={open => !open && onBlur()}
        >
          <ComboboxChips>
            {selected.map(tag => (
              <ComboboxChip key={tag.id} label={tag.name}>
                <TagDot color={tag.color} className="mr-1.5 align-middle" />
                {tag.name}
              </ComboboxChip>
            ))}

            <ComboboxChipsInput
              {...control}
              creatable
              maxLength={50}
              placeholder={selected.length > 0 ? undefined : "Find or create a tag"}
            />
          </ComboboxChips>

          <ComboboxContent>
            <ComboboxEmpty>Type a name to create the first tag.</ComboboxEmpty>

            <ComboboxList className="max-h-56">
              {(option: TagChoice) =>
                isComboboxCreateOption(option) ? (
                  <ComboboxCreateItem key="create" value={option} />
                ) : (
                  <ComboboxItem
                    key={option.id}
                    value={option}
                    // The margin centres the 8px dot in the 16px column of the create row's plus icon.
                    prefix={<TagDot color={option.color} className="mx-1" />}
                  >
                    {option.name}
                  </ComboboxItem>
                )
              }
            </ComboboxList>
          </ComboboxContent>
        </Combobox>
      )}
    </Field>
  )
}
