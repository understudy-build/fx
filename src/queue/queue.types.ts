/** How many tasks may run at once: a positive integer or `"unbounded"`. */
export type Concurrency = number | "unbounded"

/** Work to run. The signal aborts when `queue.abort` runs or the caller's own signal aborts. */
export type Task<A> = (signal: AbortSignal) => A | Promise<A>

export type Options = {
  /** Most tasks that may wait to run. Past it, `enqueue` waits for room. Default: unbounded. */
  readonly capacity?: number
  /** Default: `"unbounded"`. */
  readonly concurrency?: Concurrency
  /** Start in the `Paused` state. Default: `false`. */
  readonly paused?: boolean
}

export type EnqueueOptions = {
  /** Cancels the task while it waits for room, waits to run, or runs. */
  readonly signal?: AbortSignal
}

/**
 * Lifecycle of a queue.
 *
 * - `Open` and `Paused` accept tasks; `Paused` does not start them.
 * - `Closing` refuses new tasks and finishes the accepted ones.
 * - `Aborting` refuses new tasks, rejected the waiting ones, and waits for running tasks to settle.
 * - `Closed` is final.
 */
export type State =
  | { readonly _tag: "Open" }
  | { readonly _tag: "Paused" }
  | { readonly _tag: "Closing" }
  | { readonly _tag: "Aborting"; readonly reason: unknown }
  | { readonly _tag: "Closed" }

export type Queue = {
  readonly _tag: "Queue"
  readonly state: State
  /** Tasks currently running. */
  readonly running: number
  /** Tasks accepted and not yet started. */
  readonly waiting: number
  enqueue<A>(task: Task<A>, options?: EnqueueOptions): Promise<A>
  /** Stop starting tasks. Only affects an `Open` queue. */
  pause(): void
  /** Start tasks again. Only affects a `Paused` queue. */
  resume(): void
  /** Resolves when no task is running or waiting. */
  awaitIdle(): Promise<void>
  /** Refuse new tasks, finish accepted ones, then resolve. Later calls join the first. */
  close(): Promise<void>
  /** Refuse new tasks, reject waiting ones, abort running ones' signals, then resolve once they settle. */
  abort(reason?: unknown): Promise<void>
}
