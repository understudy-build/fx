/**
 * Retry schedule constructors used by `Fx.retry`.
 *
 * **Mental model**
 * - A schedule defines retry count and per-attempt delay.
 * - Immediate schedules report a delay of 0; delayed schedules suspend between attempts.
 *
 * **Common tasks**
 * - Use `Schedule.retries` for immediate retries.
 * - Use `Schedule.fixed` for constant-delay retries.
 * - Use `Schedule.exponential` for backoff.
 *
 * **Gotchas**
 * - `retries` counts attempts after the first one: `retries: 3` runs at most four attempts.
 * - Delays accept any `Duration.Input`; invalid ones throw `Schedule.InvalidDelayError`.
 *
 * **Quickstart**
 *
 * @example
 * ```ts
 * import { Schedule } from "@understudy-build/fx"
 *
 * const schedule = Schedule.retries(2)
 * const delay = schedule.delayForAttempt(1)
 * // => 0
 * ```
 *
 * @module
 */
import { Data } from "../data/index.ts"
import { Duration } from "../duration/index.ts"
import { Result } from "../result/index.ts"
/**
 * A retry policy: how many retries follow the first attempt and how long to
 * wait before each one. Immediate schedules return a delay of 0.
 *
 * @example
 * ```ts
 * import { Schedule } from "@understudy-build/fx"
 *
 * const policy: Schedule.Retry = Schedule.retries(3)
 * ```
 */
export type Retry = {
  readonly _tag: "RetrySchedule"
  readonly retries: number
  readonly delayForAttempt: (retryAttempt: number) => number
}

/**
 * Tagged error for invalid retry counts.
 *
 * @example
 * ```ts
 * import { Schedule } from "@understudy-build/fx"
 *
 * const error = new Schedule.InvalidRetryCountError({
 *   input: -1,
 *   message: "Schedule retries must be an integer >= 0, received: -1",
 * })
 * // => error._tag === "InvalidRetryCountError"
 * ```
 */
export class InvalidRetryCountError extends Data.TaggedError("InvalidRetryCountError")<{
  input: number
  message: string
}> {}

/**
 * Tagged error for invalid schedule delay inputs.
 *
 * @example
 * ```ts
 * import { Schedule } from "@understudy-build/fx"
 *
 * const error = new Schedule.InvalidDelayError({
 *   field: "delay",
 *   input: "oops",
 *   message: "Invalid duration string: oops",
 * })
 * // => error._tag === "InvalidDelayError"
 * ```
 */
export class InvalidDelayError extends Data.TaggedError("InvalidDelayError")<{
  field: "delay" | "baseDelay" | "maxDelay"
  input: Duration.Input
  message: string
  cause: Duration.ParseError | Duration.InvalidError
}> {}

/**
 * Tagged error for invalid exponential factors.
 *
 * @example
 * ```ts
 * import { Schedule } from "@understudy-build/fx"
 *
 * const error = new Schedule.InvalidFactorError({
 *   input: 0,
 *   message: "Schedule factor must be a finite number > 0, received: 0",
 * })
 * // => error._tag === "InvalidFactorError"
 * ```
 */
export class InvalidFactorError extends Data.TaggedError("InvalidFactorError")<{
  input: number
  message: string
}> {}

type FixedOptions = {
  /** Retries after the first attempt. */
  readonly retries: number
  /** Wait before each retry. A number is milliseconds. */
  readonly delay: Duration.Input
}

type ExponentialOptions = {
  /** Retries after the first attempt. */
  readonly retries: number
  /** Wait before the first retry. A number is milliseconds. */
  readonly baseDelay: Duration.Input
  /** Multiplier applied per retry. Default: 2. */
  readonly factor?: number | undefined
  /** Upper bound for any single wait. A number is milliseconds. */
  readonly maxDelay?: Duration.Input | undefined
}

const validateRetries = (retries: number) => {
  if (!Number.isInteger(retries) || retries < 0) {
    throw new InvalidRetryCountError({
      input: retries,
      message: `Schedule retries must be an integer >= 0, received: ${String(retries)}`,
    })
  }
}

const validateDelay = (field: "delay" | "baseDelay" | "maxDelay", input: Duration.Input): number => {
  const delay = Duration.from(input)
  if (Result.isErr(delay)) {
    throw new InvalidDelayError({ field, input, message: delay.error.message, cause: delay.error })
  }
  return Duration.toMillis(delay.value)
}

const validateFactor = (factor: number) => {
  if (!Number.isFinite(factor) || factor <= 0) {
    throw new InvalidFactorError({
      input: factor,
      message: `Schedule factor must be a finite number > 0, received: ${String(factor)}`,
    })
  }
}

const makeSchedule = (retries: number, delayForAttempt: (retryAttempt: number) => number): Retry => ({
  _tag: "RetrySchedule",
  retries,
  delayForAttempt,
})

/**
 * Retry immediately, up to `retries` times after the first attempt.
 *
 * @example
 * ```ts
 * import { Schedule } from "@understudy-build/fx"
 *
 * const schedule = Schedule.retries(2)
 * const delay = schedule.delayForAttempt(1)
 * // => 0
 * ```
 */
export const retries = (retries: number): Retry => {
  validateRetries(retries)
  return makeSchedule(retries, () => 0)
}

/**
 * Retry with a fixed delay between attempts.
 *
 * @example
 * ```ts
 * import { Duration, Schedule } from "@understudy-build/fx"
 *
 * const schedule = Schedule.fixed({ retries: 2, delay: Duration.millis(100) })
 * const delay = schedule.delayForAttempt(2)
 * // => 100
 * ```
 */
export const fixed = (options: FixedOptions): Retry => {
  validateRetries(options.retries)
  const delay = validateDelay("delay", options.delay)
  return makeSchedule(options.retries, () => delay)
}

/**
 * Retry with exponential backoff:
 * `baseDelay * factor^(retryAttempt - 1)`, optionally capped by `maxDelay`.
 *
 * @example
 * ```ts
 * import { Duration, Schedule } from "@understudy-build/fx"
 *
 * const schedule = Schedule.exponential({ retries: 3, baseDelay: Duration.millis(100) })
 * const delay = schedule.delayForAttempt(3)
 * // => 400
 * ```
 */
export const exponential = (options: ExponentialOptions): Retry => {
  validateRetries(options.retries)
  const baseDelay = validateDelay("baseDelay", options.baseDelay)
  const factor = options.factor ?? 2
  validateFactor(factor)
  const maxDelay = options.maxDelay === undefined ? undefined : validateDelay("maxDelay", options.maxDelay)

  return makeSchedule(options.retries, (retryAttempt) => {
    const delay = baseDelay * Math.pow(factor, retryAttempt - 1)
    return maxDelay === undefined ? delay : Math.min(delay, maxDelay)
  })
}
