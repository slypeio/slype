import { Link } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { Card } from "@underpin/ui/card"
import { EmptyState } from "@underpin/ui/empty-state"
import { FileIcon, LinkIcon } from "~/components/icons"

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
