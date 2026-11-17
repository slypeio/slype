import { useQueryErrorResetBoundary } from "@tanstack/react-query"
import { type ErrorComponentProps, useRouter } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { Card } from "@underpin/ui/card"
import { EmptyState } from "@underpin/ui/empty-state"
import { useEffect } from "react"
import { AlertIcon, RefreshIcon } from "~/components/icons"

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
