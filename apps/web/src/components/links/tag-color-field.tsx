import { Radio } from "@base-ui/react/radio"
import { RadioGroup } from "@base-ui/react/radio-group"
import { TAG_COLORS, type TagColor } from "@slype/core/links"
import { Field, useFieldContext } from "@underpin/ui/form"
import { ucFirst } from "@underpin/utils"

/** Picks a tag's colour from the palette, as a row of swatches the arrow keys walk. */
export function TagColorField() {
  const field = useFieldContext<TagColor>()

  return (
    <Field label="Color">
      {({ onBlur, ...control }) => (
        <RadioGroup
          {...control}
          aria-label="Color"
          value={field.state.value}
          onValueChange={value => field.handleChange(value as TagColor)}
          className="flex flex-wrap gap-2"
        >
          {TAG_COLORS.map(color => (
            <Radio.Root
              key={color}
              value={color}
              aria-label={ucFirst(color)}
              data-tag-color={color}
              onBlur={onBlur}
              className="size-6 cursor-pointer rounded-full bg-(color:--tag) ring-(color:--tag) ring-offset-2 ring-offset-canvas outline-offset-4 focus-visible:outline-2 focus-visible:outline-focus data-checked:ring-2"
            />
          ))}
        </RadioGroup>
      )}
    </Field>
  )
}
