import { Card, CardFooter, CardPanel } from "@underpin/ui/card"
import { descriptionClasses } from "@underpin/ui/classes"
import { Heading } from "@underpin/ui/heading"
import { cn } from "@underpin/ui/variants"
import type { ReactNode } from "react"

interface AuthCardProps {
  title: string
  description?: string
  children: ReactNode
  /** One sentence and a link to the neighbouring step. */
  footer?: ReactNode
}

/** The one surface on a signed-out page: a heading, the form and a link to the other step. */
export function AuthCard({ title, description, children, footer }: AuthCardProps) {
  return (
    <Card className="w-full max-w-96 shadow-modal">
      <CardPanel size="lg" className="flex flex-col gap-6">
        <header className="flex flex-col gap-1 text-center">
          <Heading size="h4" as="h1">
            {title}
          </Heading>
          {description && <p className={descriptionClasses}>{description}</p>}
        </header>

        {children}
      </CardPanel>

      {footer && (
        <CardFooter render={<p />} className={cn(descriptionClasses, "block text-center")}>
          {footer}
        </CardFooter>
      )}
    </Card>
  )
}
