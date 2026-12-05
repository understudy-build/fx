/**
 * Fixed-size durations backed by branded millisecond numbers.
 *
 * **Mental model**
 * - A `Duration` is a finite, non-negative number of milliseconds. No other value carries the brand.
 * - Unit constructors are for literals in code. `parse` and `from` decode input you do not control.
 *
 * **Common tasks**
 * - Build durations with `Duration.seconds(5)` or `Duration.minutes(2)`.
 * - Parse config strings with `Duration.parse("5 minutes")`.
 * - Normalize mixed inputs with `Duration.from(...)`.
 *
 * **Gotchas**
 * - Only fixed-size units are supported: no months, years, micros, or nanos.
 * - Unit constructors throw `Duration.InvalidError` on a negative or non-finite value; `parse` and `from` return it.
 *
 * @module
 */
import { Brand } from "../brand/index.ts"
import { Data } from "../data/index.ts"
import { Result } from "../result/index.ts"

const DurationBrand = Brand.nominal("Duration")<number>()

/**
 * Finite, non-negative milliseconds.
 */
export type Duration = Brand.Infer<typeof DurationBrand>

/**
 * Supported textual duration units.
 */
export type Unit =
  | "milli"
  | "millis"
  | "second"
  | "seconds"
  | "minute"
  | "minutes"
  | "hour"
  | "hours"
  | "day"
  | "days"
  | "week"
  | "weeks"

/**
 * String input for durations, such as `"5 minutes"`.
 */
export type StringInput = `${number} ${Unit}`

/**
 * Accepted duration input shapes. A number is milliseconds.
 */
export type Input = Duration | number | StringInput

/**
 * A string that does not spell a duration.
 *
 * @example
 * ```ts
 * import { Duration, Result } from "@understudy-build/fx"
 *
 * const parsed = Duration.parse("5 mins")
 * // => Err(Duration.ParseError)
 * ```
 */
export class ParseError extends Data.TaggedError("DurationParseError")<{
  input: string
  message: string
}> {}

/**
 * A value that is not a finite, non-negative number of milliseconds.
 *
 * @example
 * ```ts
 * import { Duration } from "@understudy-build/fx"
 *
 * const parsed = Duration.from(-5)
 * // => Err(Duration.InvalidError)
 * ```
 */
export class InvalidError extends Data.TaggedError("DurationInvalidError")<{
  input: unknown
  message: string
}> {}

const PATTERN = /^\s*(\d+(?:\.\d+)?)\s+([a-z]+)\s*$/i

const UNIT_MILLIS: ReadonlyMap<string, number> = new Map<Unit, number>([
  ["milli", 1],
  ["millis", 1],
  ["second", 1_000],
  ["seconds", 1_000],
  ["minute", 60_000],
  ["minutes", 60_000],
  ["hour", 3_600_000],
  ["hours", 3_600_000],
  ["day", 86_400_000],
  ["days", 86_400_000],
  ["week", 604_800_000],
  ["weeks", 604_800_000],
])

const make = (value: number): Result.Result<Duration, InvalidError> =>
  Number.isFinite(value) && value >= 0
    ? Result.ok(DurationBrand.unsafeMake(value))
    : Result.err(
        new InvalidError({
          input: value,
          message: `Duration must be a finite, non-negative number of milliseconds, received: ${String(value)}`,
        }),
      )

const scale = (value: number, unit: number): Duration => {
  const made = make(value * unit)
  if (Result.isErr(made)) throw made.error
  return made.value
}

/**
 * Create a duration from milliseconds. Throws `Duration.InvalidError` on a negative or non-finite value.
 */
export const millis = (value: number): Duration => scale(value, 1)

/**
 * Create a duration from seconds. Throws `Duration.InvalidError` on a negative or non-finite value.
 */
export const seconds = (value: number): Duration => scale(value, 1_000)

/**
 * Create a duration from minutes. Throws `Duration.InvalidError` on a negative or non-finite value.
 */
export const minutes = (value: number): Duration => scale(value, 60_000)

/**
 * Create a duration from hours. Throws `Duration.InvalidError` on a negative or non-finite value.
 */
export const hours = (value: number): Duration => scale(value, 3_600_000)

/**
 * Create a duration from days. Throws `Duration.InvalidError` on a negative or non-finite value.
 */
export const days = (value: number): Duration => scale(value, 86_400_000)

/**
 * Create a duration from weeks. Throws `Duration.InvalidError` on a negative or non-finite value.
 */
export const weeks = (value: number): Duration => scale(value, 604_800_000)

/**
 * Convert a duration to raw milliseconds.
 */
export const toMillis = (duration: Duration): number => duration

/**
 * Parse `"{number} {unit}"`, such as `"1.5 hours"`. Signs, exponents, and compact forms like `"5m"` are rejected.
 *
 * @example
 * ```ts
 * import { Duration } from "@understudy-build/fx"
 *
 * const parsed = Duration.parse("5 minutes")
 * // => Ok(300_000)
 * ```
 */
export const parse = (input: string): Result.Result<Duration, ParseError> => {
  const match = PATTERN.exec(input)
  const unit = match === null ? undefined : UNIT_MILLIS.get(match[2]!.toLowerCase())
  if (match !== null && unit !== undefined) {
    const made = make(Number(match[1]) * unit)
    if (Result.isOk(made)) return Result.ok(made.value)
  }
  return Result.err(
    new ParseError({
      input,
      message: `Invalid duration string: ${input}. Expected "{number} {milli|millis|second|seconds|minute|minutes|hour|hours|day|days|week|weeks}".`,
    }),
  )
}

/**
 * Decode untrusted input without throwing: milliseconds, a duration string, or an existing duration.
 *
 * @example
 * ```ts
 * import { Duration } from "@understudy-build/fx"
 *
 * const timeout = Duration.from(process.env.TIMEOUT ?? "30 seconds")
 * // => Ok(30_000) when TIMEOUT is unset
 * ```
 */
export const from = (input: unknown): Result.Result<Duration, ParseError | InvalidError> => {
  if (typeof input === "number") return make(input)
  if (typeof input === "string") return parse(input)
  return Result.err(new InvalidError({ input, message: `Invalid duration input: ${String(input)}` }))
}
