import { Data } from "../data/index.ts"

/**
 * A worker threw, could not start, or returned data that failed to decode.
 *
 * `cause` holds the thrown value as plain data (`name`, `message`, `stack` for
 * an `Error`), the schema validation error, or the runtime failure.
 */
export class WorkerError extends Data.TaggedError("MultithreadWorkerError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

/**
 * The environment cannot run workers: the optional `multithreading` package is
 * not installed, or `SharedArrayBuffer` (required for cancellation) is missing.
 */
export class UnavailableError extends Data.TaggedError("MultithreadUnavailableError")<{
  readonly missing: "multithreading" | "SharedArrayBuffer"
  readonly message: string
  readonly cause?: unknown
}> {}

/** The `multithreading` runtime refused to start its worker pool. */
export class PoolError extends Data.TaggedError("MultithreadPoolError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

/**
 * A `layer` asked for a different `maxWorkers` than the pool already running.
 * The runtime keeps one pool per process.
 */
export class ConflictError extends Data.TaggedError("MultithreadConflictError")<{
  readonly message: string
  readonly requested: number
  readonly active: number
}> {}

/** Every effect given to `firstSuccess` failed; `errors` keeps their input order. */
export class AllFailedError<E = unknown> extends Data.TaggedError("MultithreadAllFailedError")<{
  readonly errors: ReadonlyArray<unknown>
}> {
  declare readonly errors: ReadonlyArray<E>
}
