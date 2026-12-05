import { describe, expect, it } from "vitest"

import { Queue } from "../index.ts"

const deferred = <A = void>() => {
  let resolve!: (value: A | PromiseLike<A>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<A>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const tick = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

describe("Queue", () => {
  it.each([
    ["capacity", "zero", { capacity: 0 }],
    ["capacity", "a fraction", { capacity: 1.5 }],
    ["capacity", "infinity", { capacity: Number.POSITIVE_INFINITY }],
    ["concurrency", "a negative integer", { concurrency: -1 }],
    ["concurrency", "NaN", { concurrency: Number.NaN }],
  ] as const)("throws Queue.InvalidOptionError for %s set to %s", (option, _label, options) => {
    let error: unknown
    try {
      Queue.make(options)
    } catch (thrown) {
      error = thrown
    }
    expect(error).toBeInstanceOf(Queue.InvalidOptionError)
    expect(error).toMatchObject({ option })
  })

  it("supports sync and async task enqueue", async () => {
    const queue = Queue.make({ concurrency: 2 })

    const one = queue.enqueue(() => 1)
    const two = queue.enqueue(async () => {
      await tick()
      return 2
    })

    await expect(one).resolves.toBe(1)
    await expect(two).resolves.toBe(2)
    await queue.awaitIdle()
  })

  it("enforces concurrency limit", async () => {
    const queue = Queue.make({ concurrency: 2 })
    const release = deferred()

    let running = 0
    let maxRunning = 0

    const tasks = [1, 2, 3, 4].map((n) =>
      queue.enqueue(async () => {
        running += 1
        maxRunning = Math.max(maxRunning, running)
        await release.promise
        running -= 1
        return n
      }),
    )

    await tick()
    expect(maxRunning).toBe(2)
    expect(queue.running).toBe(2)
    expect(queue.waiting).toBe(2)

    release.resolve()
    await expect(Promise.all(tasks)).resolves.toEqual([1, 2, 3, 4])
  })

  it("starts tasks in FIFO order", async () => {
    const queue = Queue.make({ concurrency: 1 })

    const firstGate = deferred()
    const secondGate = deferred()
    const started: number[] = []

    const one = queue.enqueue(async () => {
      started.push(1)
      await firstGate.promise
      return 1
    })

    const two = queue.enqueue(async () => {
      started.push(2)
      await secondGate.promise
      return 2
    })

    const three = queue.enqueue(async () => {
      started.push(3)
      return 3
    })

    await tick()
    expect(started).toEqual([1])

    firstGate.resolve()
    await tick()
    expect(started).toEqual([1, 2])

    secondGate.resolve()
    await queue.awaitIdle()
    expect(started).toEqual([1, 2, 3])

    await expect(Promise.all([one, two, three])).resolves.toEqual([1, 2, 3])
  })

  it("waits for capacity in bounded queues", async () => {
    const queue = Queue.make({ capacity: 1, concurrency: 1 })

    const firstGate = deferred()
    const secondGate = deferred()

    const started: number[] = []

    const one = queue.enqueue(async () => {
      started.push(1)
      await firstGate.promise
      return 1
    })

    const two = queue.enqueue(async () => {
      started.push(2)
      await secondGate.promise
      return 2
    })

    let enqueueThreeSettled = false
    const three = queue
      .enqueue(async () => {
        started.push(3)
        return 3
      })
      .finally(() => {
        enqueueThreeSettled = true
      })

    await tick()
    expect(started).toEqual([1])
    expect(enqueueThreeSettled).toBe(false)

    firstGate.resolve()
    await tick()
    expect(started).toEqual([1, 2])
    expect(enqueueThreeSettled).toBe(false)

    secondGate.resolve()
    await queue.awaitIdle()
    expect(started).toEqual([1, 2, 3])
    expect(enqueueThreeSettled).toBe(true)

    await expect(Promise.all([one, two, three])).resolves.toEqual([1, 2, 3])
  })

  it("supports pause and resume", async () => {
    const queue = Queue.make({ capacity: 1, paused: true })
    const started: number[] = []

    const one = queue.enqueue(async () => {
      started.push(1)
      return 1
    })

    await tick()
    expect(started).toEqual([])
    expect(queue.state).toEqual({ _tag: "Paused" })

    queue.resume()

    await expect(one).resolves.toBe(1)
    expect(started).toEqual([1])
    expect(queue.state).toEqual({ _tag: "Open" })

    queue.pause()
    const two = queue.enqueue(() => 2)
    await tick()
    expect(queue.waiting).toBe(1)
    queue.resume()
    await expect(two).resolves.toBe(2)
  })

  it("awaitIdle resolves once no task is running or waiting", async () => {
    const queue = Queue.make({ concurrency: 1 })
    const gate = deferred()

    void queue.enqueue(async () => {
      await gate.promise
      return 1
    })

    let idleResolved = false
    const idle = queue.awaitIdle().then(() => {
      idleResolved = true
      return undefined
    })

    await tick()
    expect(idleResolved).toBe(false)

    gate.resolve()
    await idle
    expect(idleResolved).toBe(true)
  })

  it("close finishes accepted tasks, refuses new ones, and rejects callers waiting for room", async () => {
    const queue = Queue.make({ capacity: 1, concurrency: 1 })
    const gate = deferred()

    const one = queue.enqueue(async () => {
      await gate.promise
      return 1
    })
    const two = queue.enqueue(async () => 2)
    const three = queue.enqueue(async () => 3)

    const close = queue.close()

    expect(queue.state).toEqual({ _tag: "Closing" })
    expect(queue.close()).toBe(close)
    await expect(three).rejects.toBeInstanceOf(Queue.ClosedError)
    await expect(queue.enqueue(async () => 4)).rejects.toBeInstanceOf(Queue.ClosedError)

    gate.resolve()
    await close

    await expect(Promise.all([one, two])).resolves.toEqual([1, 2])
    expect(queue.state).toEqual({ _tag: "Closed" })
  })

  it("close on a paused queue still finishes accepted tasks", async () => {
    const queue = Queue.make({ paused: true })
    const one = queue.enqueue(() => 1)

    await queue.close()

    await expect(one).resolves.toBe(1)
  })

  it("abort rejects waiting tasks and aborts running tasks' signals", async () => {
    const queue = Queue.make({ concurrency: 1 })
    let seen: unknown

    const one = queue.enqueue(
      (signal) =>
        new Promise<number>((_resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => {
              seen = signal.reason
              reject(new Error("stopped"))
            },
            { once: true },
          )
        }),
    )
    const two = queue.enqueue(async () => 2)
    await tick()

    const settled = Promise.allSettled([one, two])
    const abort = queue.abort("stop")

    expect(queue.state).toEqual({ _tag: "Aborting", reason: "stop" })
    const [running, waiting] = await settled
    expect(running).toMatchObject({ status: "rejected", reason: new Error("stopped") })
    expect(waiting.status === "rejected" && waiting.reason).toBeInstanceOf(Queue.AbortedError)
    expect(waiting).toMatchObject({ reason: { _tag: "QueueAbortedError", reason: "stop" } })
    await abort

    expect(seen).toBe("stop")
    expect(queue.state).toEqual({ _tag: "Closed" })
  })

  it("abort during close joins the same promise and stops the remaining work", async () => {
    const queue = Queue.make({ concurrency: 1 })
    const gate = deferred()

    void queue.enqueue(() => gate.promise)
    const waiting = queue.enqueue(() => 2)

    const close = queue.close()
    const abort = queue.abort("timeout")

    expect(abort).toBe(close)
    await expect(waiting).rejects.toBeInstanceOf(Queue.AbortedError)
    gate.resolve()
    await close
    expect(queue.state).toEqual({ _tag: "Closed" })
  })

  it("handles per-task AbortSignal before and during execution", async () => {
    const queue = Queue.make({ concurrency: 1 })

    const abortedBeforeStart = new AbortController()
    abortedBeforeStart.abort("before-start")

    await expect(queue.enqueue(async () => 1, { signal: abortedBeforeStart.signal })).rejects.toBeInstanceOf(
      Queue.TaskAbortedError,
    )

    const duringExecution = new AbortController()

    const running = queue.enqueue(
      (signal) =>
        new Promise<void>((_resolve, reject) => {
          const onAbort = () => reject(new Queue.TaskAbortedError({ reason: signal.reason }))
          if (signal.aborted) {
            onAbort()
            return
          }
          signal.addEventListener("abort", onAbort, { once: true })
        }),
      { signal: duringExecution.signal },
    )

    duringExecution.abort("during-execution")

    await expect(running).rejects.toBeInstanceOf(Queue.TaskAbortedError)
  })

  it("cancels enqueue while waiting for bounded capacity", async () => {
    const queue = Queue.make({ capacity: 1, paused: true })
    const waitingTask = new AbortController()
    let waitingTaskStarted = false

    const one = queue.enqueue(async () => 1)
    const two = queue.enqueue(
      async () => {
        waitingTaskStarted = true
        return 2
      },
      { signal: waitingTask.signal },
    )

    waitingTask.abort("cancelled while waiting")

    await expect(two).rejects.toBeInstanceOf(Queue.TaskAbortedError)
    expect(waitingTaskStarted).toBe(false)

    queue.resume()
    await expect(one).resolves.toBe(1)
  })

  it("exposes Queue.is guard", () => {
    const queue = Queue.make()
    expect(Queue.is(queue)).toBe(true)
    expect(Queue.is({})).toBe(false)
  })
})
