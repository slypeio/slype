import { describe, expect, it, mock, spyOn } from "bun:test"
import { createReconcileScheduler } from "./kv-sync"

const MINUTE = 60_000

/** The `JobState` row, held in memory. */
function createTimes() {
  let times = { dueAt: 0, retryAt: 0 }

  return {
    get: async () => times,
    set: async (next: typeof times) => {
      times = next
    },
  }
}

function createScheduler({ parked = false, failing = false } = {}) {
  const clock = { now: 0 }
  const state = { parked, failing }
  const times = createTimes()
  const reconcile = mock(async () => {
    if (state.failing) {
      throw new Error("Cloudflare KV answered 503 to GET: no details")
    }
  })

  function createInstance() {
    return createReconcileScheduler({
      reconcile,
      hasParkedRows: async () => state.parked,
      state: times,
      now: () => clock.now,
    })
  }

  return { clock, state, reconcile, reconcileWhenDue: createInstance(), createInstance }
}

describe("createReconcileScheduler", () => {
  it("should run at the first call, then wait an hour", async () => {
    const { clock, reconcile, reconcileWhenDue } = createScheduler()

    await reconcileWhenDue()
    clock.now = 59 * MINUTE
    await reconcileWhenDue()
    clock.now = 60 * MINUTE
    await reconcileWhenDue()

    expect(reconcile).toHaveBeenCalledTimes(2)
  })

  it("should follow one schedule across instances", async () => {
    const { clock, reconcile, reconcileWhenDue, createInstance } = createScheduler()
    const restarted = createInstance()

    await reconcileWhenDue()
    clock.now = 30 * MINUTE
    await restarted()

    expect(reconcile).toHaveBeenCalledTimes(1)
  })

  it("should run early when a row is parked", async () => {
    const { clock, state, reconcile, reconcileWhenDue } = createScheduler()

    await reconcileWhenDue()
    state.parked = true
    clock.now = MINUTE
    await reconcileWhenDue()

    expect(reconcile).toHaveBeenCalledTimes(2)
  })

  it("should wait 5 minutes after a failure, even with parked rows", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {})
    const { clock, state, reconcile, reconcileWhenDue } = createScheduler({
      parked: true,
      failing: true,
    })

    // A KV outage: every row parks and the sync loop calls in every 2 seconds.
    for (let tick = 0; tick <= 150; tick += 1) {
      clock.now = tick * 2000
      await reconcileWhenDue()
    }

    const callsDuringOutage = reconcile.mock.calls.length

    state.failing = false
    clock.now = 10 * MINUTE
    await reconcileWhenDue()
    consoleError.mockRestore()

    // Five minutes of ticks, 151 calls: one reconcile at the start and one 5 minutes later.
    expect(callsDuringOutage).toBe(2)
    expect(reconcile).toHaveBeenCalledTimes(3)
  })
})
