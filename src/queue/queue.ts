/**
 * Promise-based FIFO work queue with concurrency, capacity, pausing, and close or abort.
 *
 * **Mental model**
 * - A queue runs at most `concurrency` tasks and holds at most `capacity` waiting tasks.
 * - `enqueue` returns a promise for each task's result. Past capacity, it waits for room.
 * - `queue.state` is one of `Open`, `Paused`, `Closing`, `Aborting`, or `Closed`.
 *
 * **Common tasks**
 * - Create a queue with `Queue.make({ capacity, concurrency })`.
 * - Pause and resume processing, or await the idle state.
 * - `close()` finishes accepted work; `abort(reason)` rejects waiting work and aborts running tasks' signals.
 *
 * **Gotchas**
 * - A task that ignores its signal keeps running after `abort`; the abort promise waits for it to settle.
 * - Invalid options throw `Queue.InvalidOptionError` from `make`.
 *
 * **Quickstart**
 *
 * @example
 * ```ts
 * import { Queue } from "@understudy-build/fx"
 *
 * const queue = Queue.make({ concurrency: 2 })
 * const result = await queue.enqueue((signal) => fetch("/jobs", { signal }))
 * await queue.close()
 * ```
 *
 * @module
 */
import { Data } from "../data/index.ts"
import type { EnqueueOptions, Options, Queue, State, Task } from "./queue.types.ts"

export type { Concurrency, EnqueueOptions, Options, Queue, State, Task } from "./queue.types.ts"

/**
 * Raised by `enqueue` once the queue no longer accepts tasks.
 *
 * @example
 * ```ts
 * import { Queue } from "@understudy-build/fx"
 *
 * const queue = Queue.make()
 * await queue.close()
 * await queue.enqueue(() => 1)
 * // => rejects with Queue.ClosedError
 * ```
 */
export class ClosedError extends Data.TaggedError("QueueClosedError") {}

/**
 * Rejects tasks still waiting when `queue.abort(reason)` runs.
 *
 * @example
 * ```ts
 * import { Queue } from "@understudy-build/fx"
 *
 * const error = new Queue.AbortedError({ reason: "shutdown" })
 * // => { _tag: "QueueAbortedError", reason: "shutdown" }
 * ```
 */
export class AbortedError extends Data.TaggedError("QueueAbortedError")<{ reason: unknown }> {}

/**
 * Rejects a task whose signal aborted before it started.
 *
 * @example
 * ```ts
 * import { Queue } from "@understudy-build/fx"
 *
 * const error = new Queue.TaskAbortedError({ reason: "cancelled" })
 * // => { _tag: "QueueTaskAbortedError", reason: "cancelled" }
 * ```
 */
export class TaskAbortedError extends Data.TaggedError("QueueTaskAbortedError")<{ reason: unknown }> {}

/**
 * Thrown by `Queue.make` for a capacity or concurrency that is not a positive integer.
 *
 * @example
 * ```ts
 * import { Queue } from "@understudy-build/fx"
 *
 * Queue.make({ capacity: 0 })
 * // => throws Queue.InvalidOptionError { option: "capacity", input: 0 }
 * ```
 */
export class InvalidOptionError extends Data.TaggedError("QueueInvalidOptionError")<{
  option: "capacity" | "concurrency"
  input: number
  message: string
}> {}

type Entry<A> = {
  readonly task: Task<A>
  readonly signal: AbortSignal | undefined
  resolve(value: A | PromiseLike<A>): void
  reject(reason: unknown): void
}

type Waiter = {
  resolve(): void
  reject(reason: Error): void
}

const limit = (option: "capacity" | "concurrency", input: number | "unbounded" | undefined): number => {
  if (input === undefined || input === "unbounded") return Number.POSITIVE_INFINITY
  if (Number.isInteger(input) && input > 0) return input
  throw new InvalidOptionError({
    option,
    input,
    message: `Queue ${option} must be a positive integer, received: ${String(input)}`,
  })
}

const toError = (reason: unknown): Error =>
  reason instanceof Error ? reason : new Error("Queue rejection reason was not an Error", { cause: reason })

const taskAborted = (signal: AbortSignal) => new TaskAbortedError({ reason: signal.reason })

/**
 * Check if a value is a `Queue`.
 *
 * @example
 * ```ts
 * import { Queue } from "@understudy-build/fx"
 *
 * const isQueue = Queue.is(Queue.make())
 * // => true
 * ```
 */
export const is = (value: unknown): value is Queue =>
  typeof value === "object" && value !== null && "_tag" in value && value._tag === "Queue"

/**
 * Create a queue. Omit `capacity` for an unbounded waiting list.
 *
 * @example
 * ```ts
 * import { Queue } from "@understudy-build/fx"
 *
 * const uploads = Queue.make({ capacity: 100, concurrency: 4 })
 * const state = uploads.state._tag
 * // => "Open"
 * ```
 */
export const make = (options?: Options): Queue => {
  const capacity = limit("capacity", options?.capacity)
  const concurrency = limit("concurrency", options?.concurrency)

  let state: State = options?.paused === true ? { _tag: "Paused" } : { _tag: "Open" }
  let running = 0
  let pumping = false
  let closed: PromiseWithResolvers<void> | undefined

  const waiting: Entry<unknown>[] = []
  const waiters: Waiter[] = []
  const idle = new Set<() => void>()
  const controller = new AbortController()

  const accepts = () => state._tag === "Open" || state._tag === "Paused"

  const settle = () => {
    if (running > 0 || waiting.length > 0) return
    for (const resolve of idle) resolve()
    idle.clear()
    if (state._tag === "Closing" || state._tag === "Aborting") {
      state = { _tag: "Closed" }
      closed?.resolve()
    }
  }

  const admit = () => {
    while (waiters.length > 0 && waiting.length < capacity && accepts()) waiters.shift()?.resolve()
  }

  const refuseWaiters = () => {
    for (const waiter of waiters.splice(0)) waiter.reject(new ClosedError())
  }

  const run = <A>(entry: Entry<A>) => {
    running += 1
    const signal = entry.signal === undefined ? controller.signal : AbortSignal.any([controller.signal, entry.signal])
    let result: Promise<A>
    try {
      result = signal.aborted ? Promise.reject(taskAborted(signal)) : Promise.resolve(entry.task(signal))
    } catch (error) {
      result = Promise.reject(toError(error))
    }

    void result
      .then(
        (value) => {
          entry.resolve(value)
          return undefined
        },
        (error: unknown) => {
          entry.reject(toError(error))
          return undefined
        },
      )
      .finally(() => {
        running -= 1
        admit()
        pump()
      })
  }

  const pump = () => {
    if (pumping) return
    pumping = true
    try {
      while ((state._tag === "Open" || state._tag === "Closing") && running < concurrency && waiting.length > 0) {
        const entry = waiting.shift()!
        admit()
        run(entry)
      }
      settle()
    } finally {
      pumping = false
    }
  }

  const push = <A>(task: Task<A>, signal: AbortSignal | undefined) =>
    new Promise<A>((resolve, reject) => {
      waiting.push({ task, signal, resolve, reject })
      pump()
    })

  const room = (signal: AbortSignal | undefined) =>
    new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const index = waiters.indexOf(waiter)
        if (index !== -1) waiters.splice(index, 1)
        reject(taskAborted(signal!))
      }
      const waiter: Waiter = {
        resolve: () => {
          signal?.removeEventListener("abort", onAbort)
          resolve()
        },
        reject: (error) => {
          signal?.removeEventListener("abort", onAbort)
          reject(error)
        },
      }
      signal?.addEventListener("abort", onAbort, { once: true })
      waiters.push(waiter)
    })

  const ending = () => {
    closed ??= Promise.withResolvers<void>()
    return closed.promise
  }

  return {
    _tag: "Queue",

    get state() {
      return state
    },

    get running() {
      return running
    },

    get waiting() {
      return waiting.length
    },

    enqueue<A>(task: Task<A>, options?: EnqueueOptions): Promise<A> {
      const signal = options?.signal
      if (signal?.aborted === true) return Promise.reject(taskAborted(signal))
      if (!accepts()) return Promise.reject(new ClosedError())
      if (waiting.length < capacity) return push(task, signal)

      return room(signal).then(() => {
        if (signal?.aborted === true) throw taskAborted(signal)
        if (!accepts()) throw new ClosedError()
        return push(task, signal)
      })
    },

    pause() {
      if (state._tag === "Open") state = { _tag: "Paused" }
    },

    resume() {
      if (state._tag !== "Paused") return
      state = { _tag: "Open" }
      pump()
    },

    awaitIdle() {
      if (running === 0 && waiting.length === 0) return Promise.resolve()
      return new Promise<void>((resolve) => {
        idle.add(resolve)
      })
    },

    close() {
      const promise = ending()
      if (!accepts()) return promise
      state = { _tag: "Closing" }
      refuseWaiters()
      pump()
      return promise
    },

    abort(reason?: unknown) {
      const promise = ending()
      if (state._tag === "Aborting" || state._tag === "Closed") return promise
      state = { _tag: "Aborting", reason }
      controller.abort(reason)
      const error = new AbortedError({ reason })
      for (const entry of waiting.splice(0)) entry.reject(error)
      refuseWaiters()
      settle()
      return promise
    },
  }
}
