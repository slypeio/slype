import type { ComponentProps } from "react"
import { Button } from "~/components/button"
import { GithubIcon } from "~/components/icons"
import { GITHUB_URL } from "~/lib/links"

interface ButtonLinkProps extends Pick<
  ComponentProps<typeof Button>,
  "variant" | "size" | "prefix" | "className" | "children"
> {
  href: string
}

/** A `Button` drawn as a link. */
export function ButtonLink({ href, ...props }: ButtonLinkProps) {
  return (
    <Button
      // The label is the children, which the button renders inside the link.
      // oxlint-disable-next-line jsx-a11y/control-has-associated-label
      render={<a href={href} />}
      {...props}
    />
  )
}

/** A secondary `ButtonLink` to the repo on GitHub, with the GitHub mark before the label. */
export function GithubButtonLink(props: Omit<ButtonLinkProps, "href" | "variant" | "prefix">) {
  return <ButtonLink href={GITHUB_URL} prefix={<GithubIcon className="size-4" />} {...props} />
}
