import { TaggedError } from "../data/data.ts"

/** Why a worker run or pool operation failed across the thread boundary. */
export type WorkerErrorReason = "thrown" | "crashed" | "decode" | "clone" | "closed" | "start"

/**
 * A worker failed across the thread boundary: threw an exception, crashed,
 * failed to start, refused a non-cloneable payload, failed schema decoding, or
 * ran against a closed pool.
 */
export class WorkerError extends TaggedError("WorkerError")<{
  readonly reason: WorkerErrorReason
  readonly message: string
  readonly cause?: unknown
}> {}

/**
 * The host environment cannot run web workers because global `Worker` is missing.
 */
export class UnavailableError extends TaggedError("WorkerUnavailableError")<{
  readonly missing: "Worker"
  readonly message: string
  readonly cause?: unknown
}> {}
