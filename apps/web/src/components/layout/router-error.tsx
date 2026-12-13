import { useQueryErrorResetBoundary } from "@tanstack/react-query"
import { type ErrorComponentProps, Link, useRouter } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { Card } from "@underpin/ui/card"
import { EmptyState } from "@underpin/ui/empty-state"
import { AlertIcon, FileIcon, RefreshIcon } from "@underpin/ui/icons"
import { NotFound } from "@underpin/ui/not-found"
import { useEffect } from "react"
import { LinkIcon } from "~/components/icons"
import { useTrackNotFound } from "~/lib/analytics"

/** The page for a URL no route matches, or for a record that no longer exists. */
export function NotFoundPage() {
  useTrackNotFound()

  return (
    <div className="mx-auto w-full max-w-lg p-5">
      <NotFound
        description="This URL does not match any page."
        icon={<FileIcon />}
        action={
          <Button render={<Link to="/links" />} prefix={<LinkIcon />}>
            Go to links
          </Button>
        }
      />
    </div>
  )
}

/** The fallback for a failed load or a render error, in place of a white screen. */
export function RouterError({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  const { reset: resetQueries } = useQueryErrorResetBoundary()

  useEffect(() => {
    console.error(error)
  }, [error])

  function retry() {
    resetQueries()
    reset()
    void router.invalidate()
  }

  return (
    <div className="mx-auto w-full max-w-lg p-5">
      <Card>
        <EmptyState
          icon={<AlertIcon />}
          title="Something went wrong"
          description="The page failed to load. Try again, or reload the page."
          action={
            <Button variant="secondary" prefix={<RefreshIcon />} onClick={retry}>
              Try again
            </Button>
          }
        />
      </Card>
    </div>
  )
}
