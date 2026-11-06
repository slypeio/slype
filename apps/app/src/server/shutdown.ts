interface ShutdownOptions {
  server: { stop(): Promise<void> }
  backgroundTasks: { settle(): Promise<void> }
  clickStorage: { close(): Promise<void> }
}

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

/**
 * Stops in the order clicks travel. The server finishes its requests, the handler's tasks put their
 * clicks in the buffer, and the storage saves the buffer.
 */
export function createShutdown({ server, backgroundTasks, clickStorage }: ShutdownOptions) {
  return async function shutDown() {
    await server.stop()
    await backgroundTasks.settle()
    await clickStorage.close()
  }
}
