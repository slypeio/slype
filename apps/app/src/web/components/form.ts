import { fieldComponents, fieldContext, formComponents, formContext } from "@dirstack/ui/form"
import { getErrorMessage } from "@dirstack/utils"
import { type AnyFormApi, createFormHook, revalidateLogic } from "@tanstack/react-form"

const formHook = createFormHook({ fieldContext, formContext, fieldComponents, formComponents })

/** The app's form hook. Validation stays quiet until the first submit, then runs on every change. */
// oxlint-disable-next-line func-style -- The annotation carries the hook's inferred generics.
export const useAppForm: typeof formHook.useAppForm = options =>
  formHook.useAppForm({ validationLogic: revalidateLogic(), ...options })

/** Runs a form's request. A failure shows in the form's `FormError`, so `onSubmit` never rejects. */
export async function submit(form: AnyFormApi, run: () => Promise<void>) {
  try {
    await run()
  } catch (error) {
    form.setErrorMap({ onSubmit: { form: getErrorMessage(error), fields: {} } })
  }
}
