import { describe, expect, it } from "bun:test"
import { createShutdown } from "~/server/shutdown"

function createFakes(stop: (closeActiveConnections?: boolean) => Promise<void>) {
  const steps: string[] = []

  return {
    steps,
    server: {
      stop(closeActiveConnections?: boolean) {
        steps.push(closeActiveConnections ? "force stop" : "stop")
        return stop(closeActiveConnections)
      },
    },
    backgroundTasks: {
      async settle() {
        steps.push("settle")
      },
    },
    clickStorage: {
      async close() {
        steps.push("close")
      },
    },
  }
}

describe("createShutdown", () => {
  it("saves clicks after the server and its tasks finish", async () => {
    const { steps, ...options } = createFakes(async () => {})

    await createShutdown(options)()

    expect(steps).toEqual(["stop", "force stop", "settle", "close"])
  })

  it("closes connections that outlast the grace period", async () => {
    // A graceful stop that never resolves is what an idle keep-alive connection causes.
    const { steps, ...options } = createFakes(closeActiveConnections =>
      closeActiveConnections ? Promise.resolve() : new Promise(() => {}),
    )

    await createShutdown({ ...options, gracePeriodMs: 1 })()

    expect(steps).toEqual(["stop", "force stop", "settle", "close"])
  })
})
