import type { AnyFormApi } from "@tanstack/react-form"
import { getApiErrorMessage } from "~/lib/errors"

/**
 * Shows a server's answer on one field. It uses the `onDynamic` slot because a blur clears a field's
 * `onSubmit` error. That would remove the message on mouse down, move the submit button out from
 * under the pointer and lose the click. The form's validator clears this one on the next change
 * or submit.
 */
export function setFieldError(form: AnyFormApi, field: string, message: string) {
  form.setErrorMap({ onDynamic: { form: undefined, fields: { [field]: message } } })
}

/** Runs a form's request. A failure shows in the form's `FormError`, so `onSubmit` never rejects. */
export async function submit(form: AnyFormApi, run: () => Promise<void>) {
  try {
    await run()
  } catch (error) {
    form.setErrorMap({ onSubmit: { form: getApiErrorMessage(error), fields: {} } })
  }
}
