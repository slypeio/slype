import { mergeProps } from "@base-ui/react"
import { useRender } from "@base-ui/react/use-render"
import { LoadingIcon } from "@underpin/ui/icons"
import type { ReactNode } from "react"
import { cn, variants, type VariantProps } from "~/lib/variants"

const buttonVariants = variants({
  base: [
    "relative inline-flex shrink-0 items-center justify-center rounded-full whitespace-nowrap",
    "transition-[color,background-color,border-color,translate] duration-150 ease-out-expo",
    "not-disabled:cursor-pointer disabled:cursor-not-allowed",
    // A press nudges the button down 1px, quicker than it comes back.
    "active:not-disabled:translate-y-px active:not-disabled:duration-75",
  ],

  variants: {
    // Primary is the page's main action, in the brand accent. Secondary is every other one.
    variant: {
      primary: "bg-brand text-brand-on shadow-control hover:not-disabled:bg-brand/90",
      secondary:
        "border border-edge-strong bg-surface text-ink shadow-control hover:not-disabled:border-edge-solid hover:not-disabled:bg-fill-subtle",
    },
    // `sm` (36px) in the nav bar, `md` (40px) beside a field, `lg` (44px) for a call to action.
    size: {
      sm: "h-9 gap-1.5 px-3.5 text-site-label",
      md: "h-10 gap-2 px-4.5 text-site-button",
      lg: "h-11 gap-2 px-5 text-site-button-large",
    },
  },

  defaultVariants: {
    variant: "secondary",
    size: "lg",
  },
})

interface ButtonProps
  // `prefix` is an RDFa attribute on every element. Here it is an icon.
  extends Omit<useRender.ComponentProps<"button">, "prefix">, VariantProps<typeof buttonVariants> {
  /** An icon before the label. */
  prefix?: ReactNode
  /** Shows a spinner in place of the label and blocks another press. */
  isPending?: boolean
}

/** The site's button. A link passes `render={<a href="…" />}`, which `ButtonLink` does. */
export function Button({
  variant,
  size,
  prefix,
  isPending,
  disabled,
  render,
  className,
  children,
  ...props
}: ButtonProps) {
  return useRender({
    defaultTagName: "button",
    render,
    props: mergeProps<"button">(
      {
        // A plain button never submits a form by accident. A submit button passes its `type`.
        ...(!render && { type: "button" as const }),
        className: buttonVariants({ variant, size, className }),
        disabled: isPending ? true : disabled,
        "aria-busy": isPending ? true : undefined,
        children: (
          <>
            {isPending && <LoadingIcon className="absolute size-4 animate-spin" />}
            {prefix && <span className={cn("flex", isPending && "invisible")}>{prefix}</span>}
            {/* The label keeps its width while hidden, so the button does not resize. */}
            <span className={isPending ? "invisible" : undefined}>{children}</span>
          </>
        ),
      },
      props,
    ),
  })
}
