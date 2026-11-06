import { fieldComponents, fieldContext, formComponents, formContext } from "@dirstack/ui/form"
import { createFormHook } from "@tanstack/react-form"
import { getFormOptions } from "~/web/lib/forms"

export { setFieldError, submit } from "~/web/lib/forms"

const formHook = createFormHook({ fieldContext, formContext, fieldComponents, formComponents })

/** The app's form hook, with the behavior `getFormOptions` sets. */
// oxlint-disable-next-line func-style -- The annotation carries the hook's inferred generics.
export const useAppForm: typeof formHook.useAppForm = options =>
  formHook.useAppForm(getFormOptions(options))
