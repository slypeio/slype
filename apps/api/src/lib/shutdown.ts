// `docker stop` sends SIGKILL after 10 seconds, and saving the clicks must finish before that.
const DEFAULT_GRACE_PERIOD_MS = 5000
const ANALYTICS_CLOSE_TIMEOUT_MS = 2000

/** Tracks work that outlives a response, so shutdown can wait for it. */
export function createBackgroundTasks() {
  const tasks = new Set<Promise<unknown>>()

  function waitUntil(task: Promise<unknown>) {
    tasks.add(task)

    void task
      .catch(() => {})
      .finally(() => {
        tasks.delete(task)
      })
  }

  async function settle() {
    await Promise.allSettled(tasks)
  }

  return { waitUntil, settle }
}

interface ShutdownOptions {
  server: { stop(closeActiveConnections?: boolean): Promise<void> }
  backgroundTasks: { settle(): Promise<void> }
  clickStorage: { close(): Promise<void> }
  analytics?: { close(timeout: number): Promise<void> }
  gracePeriodMs?: number
}

/**
 * Stops in the order clicks travel. The server finishes its requests, the handler's tasks put their
 * clicks in the buffer, and the storage saves the buffer.
 *
 * A graceful stop also waits for idle connections, which a proxy or browser can hold open for as
 * long as it likes. After the grace period the server closes whatever is left.
 */
export function createShutdown({
  server,
  backgroundTasks,
  clickStorage,
  analytics,
  gracePeriodMs = DEFAULT_GRACE_PERIOD_MS,
}: ShutdownOptions) {
  return async function shutDown() {
    await Promise.race([server.stop(), Bun.sleep(gracePeriodMs)])
    await server.stop(true)
    await backgroundTasks.settle()
    // Analytics closes beside the clicks with a short deadline of its own, so it never holds them up.
    await Promise.all([clickStorage.close(), analytics?.close(ANALYTICS_CLOSE_TIMEOUT_MS)])
  }
}
