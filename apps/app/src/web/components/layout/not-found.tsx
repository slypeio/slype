import { Button } from "@dirstack/ui/button"
import { Card } from "@dirstack/ui/card"
import { EmptyState } from "@dirstack/ui/empty-state"
import { Link } from "@tanstack/react-router"
import { FileIcon, LinkIcon } from "~/web/components/icons"

/** The page for a URL no route matches. */
export function NotFound() {
  return (
    <div className="mx-auto w-full max-w-lg p-5">
      <Card>
        <EmptyState
          icon={<FileIcon />}
          title="Page not found"
          description="This URL does not match any page."
          action={
            <Button render={<Link to="/links" />} prefix={<LinkIcon />}>
              Go to links
            </Button>
          }
        />
      </Card>
    </div>
  )
}
