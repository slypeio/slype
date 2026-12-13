import { describe, expect, it, mock } from "bun:test"
import { type AnyFormApi, FieldApi } from "@tanstack/react-form"
import { useAppForm } from "@underpin/ui/app-form"
import { renderToStaticMarkup } from "react-dom/server"
import { z } from "zod"
import { setFieldError, submit } from "~/lib/forms"

const schema = z.object({ name: z.string().min(1, "Enter a name.") })

/** A form whose request runs `attempt`, with one mounted field as the dashboard has. */
function createForm(attempt: (form: AnyFormApi) => void, name = "acme", onSubmit?: () => string) {
  const requests: string[] = []
  const render = mock<(form: AnyFormApi) => null>(() => null)

  function TestForm() {
    const form = useAppForm({
      defaultValues: { name },
      validators: { onDynamic: schema, onSubmit },
      onSubmit: ({ value, formApi }) => {
        return submit(formApi, async () => {
          requests.push(value.name)
          attempt(formApi)
        })
      },
    })

    return render(form)
  }

  renderToStaticMarkup(<TestForm />)

  const call = render.mock.calls[0]
  if (!call) {
    throw new Error("The form did not render.")
  }

  const [form] = call
  form.mount()

  const field = new FieldApi({ form, name: "name" })

  field.mount()

  /** Submits the way `Form` from `@underpin/ui` does. */
  async function press() {
    await form.validate("submit")
    await form.handleSubmit()
  }

  return { field, form, press, requests }
}

describe("useAppForm", () => {
  it("should validate changes only after the first submit", async () => {
    const { field, press } = createForm(() => undefined)

    field.handleChange("")
    expect(field.state.meta.errors).toEqual([])

    await press()
    expect(field.state.meta.errors).toHaveLength(1)

    field.handleChange("acme")
    expect(field.state.meta.errors).toEqual([])
    field.handleChange("")
    expect(field.state.meta.errors).toHaveLength(1)
  })

  it("should send the same values again after a form error", async () => {
    const { form, press, requests } = createForm(() => {
      throw new Error("Server down")
    })

    await press()
    expect(String(form.state.errorMap.onSubmit)).toBe("Server down")

    await press()
    await press()

    expect(requests).toEqual(["acme", "acme", "acme"])
  })

  it("should send the same values again after a field error", async () => {
    const { press, requests } = createForm(formApi => {
      setFieldError(formApi, "name", "That name is taken.")
    })

    await press()
    await press()

    expect(requests).toHaveLength(2)
  })

  it("should keep a field error through a blur, so the layout holds still for the click", async () => {
    const { field, press, requests } = createForm(formApi => {
      setFieldError(formApi, "name", "That name is taken.")
    })

    await press()
    field.handleBlur()

    expect(field.state.meta.errors).toEqual(["That name is taken."])

    await press()

    expect(requests).toHaveLength(2)
  })

  it("should clear a field error when the value changes", async () => {
    const { field, press } = createForm(formApi => {
      setFieldError(formApi, "name", "That name is taken.")
    })

    await press()
    field.handleChange("other")

    expect(field.state.meta.errors).toEqual([])
  })

  it("should clear the old error when a resubmit succeeds", async () => {
    let shouldFail = true

    const { form, press, requests } = createForm(() => {
      if (shouldFail) {
        throw new Error("Server down")
      }
    })

    await press()
    shouldFail = false
    await press()

    expect(requests).toHaveLength(2)
    expect(form.state.errorMap.onSubmit).toBeUndefined()
    expect(form.state.isValid).toBe(true)
  })

  it("should still refuse values that fail validation", async () => {
    const { form, press, requests } = createForm(() => undefined, "")

    await press()
    await press()

    expect(requests).toEqual([])
    expect(form.state.isValid).toBe(false)
  })

  it("should keep a form's own submit validator", async () => {
    function onSubmit() {
      return "Refused"
    }

    const { form, press, requests } = createForm(() => undefined, "acme", onSubmit)

    await press()

    expect(form.state.errorMap.onSubmit).toBe("Refused")
    expect(requests).toEqual([])
  })
})

describe("submit", () => {
  it("should not reject when the request fails", async () => {
    const { press } = createForm(() => {
      throw new Error("Server down")
    })

    expect(press()).resolves.toBeUndefined()
  })
})
