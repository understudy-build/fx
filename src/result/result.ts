/**
 * Synchronous success/error primitives with typed channels (`Ok` / `Err`).
 *
 * **Mental model**
 * - `Result<A, E>` makes success and failure explicit.
 * - Use `flatMap` to sequence fallible operations without throwing.
 * - Use `match` when a caller must turn both branches into one value.
 *
 * **Common tasks**
 * - Construct with `Result.ok`, `Result.err`, `Result.fromTry`, `Result.fromNullable`.
 * - Transform with `Result.map`, `Result.mapErr`, `Result.mapBoth`, `Result.flatMap`.
 * - Handle terminal branches with `Result.match`.
 *
 * **Gotchas**
 * - `Result.err` short-circuits in `Fx.gen`.
 * - Keep domain errors in the `E` channel instead of throwing.
 * - Use `unwrapOr` only when an error can intentionally collapse to a neutral fallback; do not use it to ignore domain failures.
 *
 * **Quickstart**
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const parsed = Result.fromTry(() => Number.parseInt("42", 10))
 * const doubled = Result.map(parsed, (value) => value * 2)
 * ```
 *
 * @module
 */
import { none, some } from "../option/option.constructors.ts"
import type { Option } from "../option/option.types.ts"
import { dual } from "../shared/dual.ts"
import { err, ok } from "./result.constructors.ts"
import { ThrownError } from "./result.thrown-error.ts"
import type {
  FromTryOptions,
  Result as ResultType,
  ResultAll,
  ResultFlatMap,
  ResultFromTry,
  ResultMap,
  ResultMapBoth,
  ResultMapErr,
  ResultMatch,
  ResultTap,
  ResultTapErr,
  ResultOrElse,
  ResultFilter,
  ResultUnwrapOr,
  ResultUnwrapOrElse,
} from "./result.types.ts"

/**
 * Re-exported `Result` type.
 *
 * @example
 * ```ts
 * import type { Result } from "@understudy-build/fx"
 *
 * type Example = Result.Result<unknown, unknown>
 * ```
 */
export type Result<T, E> = ResultType<T, E>

/* oxlint-disable no-unsafe-type-assertion -- Result constructors encode Fx phantom channels and iterator contracts via type-level markers. */

// ============================================================================
// Constructors
// ============================================================================

export { err, ok } from "./result.constructors.ts"

export {
  /**
   * The error `Result.fromTry` returns when the callback throws and no `catch`
   * maps it. `cause` is the thrown value, unchanged.
   *
   * @example
   * ```ts
   * import { Result } from "@understudy-build/fx"
   *
   * const parsed = Result.fromTry(() => JSON.parse("{"))
   * if (Result.isErr(parsed)) console.error(parsed.error.cause)
   * // => the SyntaxError JSON.parse threw
   * ```
   */
  ThrownError,
}

// ============================================================================
// Type Guards
// ============================================================================

/**
 * Check if a Result is successful.
 *
 * @param result - The Result to check
 * @returns true if the Result is Ok
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const isOk = Result.isOk(Result.ok(1))
 * // => true
 * ```
 */
export const isOk = <T, E>(result: ResultType<T, E>): result is Extract<ResultType<T, E>, { _tag: "Ok" }> =>
  result._tag === "Ok"

/**
 * Check if a Result is an error.
 *
 * @param result - The Result to check
 * @returns true if the Result is an error
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const isErr = Result.isErr(Result.err("boom"))
 * // => true
 * ```
 */
export const isErr = <T, E>(result: ResultType<T, E>): result is Extract<ResultType<T, E>, { _tag: "Err" }> =>
  result._tag === "Err"

// ============================================================================
// Transformations (curried for pipe)
// ============================================================================

/**
 * Transform the success value of a Result.
 * If the Result is an error, it passes through unchanged.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `map(result, fn)`
 * - Data-last: `pipe(result, map(fn))`
 *
 * @param fn - Function that transforms the success value
 * @returns The mapped Result in data-first form, or a function that maps a Result in data-last form
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const input = Result.ok(2)
 * const dataFirst = Result.map(input, (n) => n + 1)
 * // => { _tag: "Ok", value: 3 }
 *
 * const dataLast = Result.map((n: number) => n + 1)(input)
 * // => { _tag: "Ok", value: 3 }
 * ```
 */
/* oxlint-disable no-explicit-any, no-unsafe-return, no-unsafe-type-assertion -- Required for overloaded return types in curried functions */
export const map: ResultMap = dual(2, (result: ResultType<unknown, unknown>, fn: (value: unknown) => unknown) => {
  if (result._tag === "Err") return result as any
  return ok(fn(result.value)) as any
})
/* oxlint-enable no-explicit-any, no-unsafe-return, no-unsafe-type-assertion */

/**
 * Transform the error value of a Result.
 * If the Result is successful, it passes through unchanged.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `mapErr(result, fn)`
 * - Data-last: `pipe(result, mapErr(fn))`
 *
 * @param fn - Function that transforms the error value
 * @returns The mapped Result in data-first form, or a function that maps Result errors in data-last form
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const input = Result.err("missing")
 * const dataFirst = Result.mapErr(input, (msg) => msg.toUpperCase())
 * // => { _tag: "Err", error: "MISSING" }
 *
 * const dataLast = Result.mapErr((msg: string) => msg.toUpperCase())(input)
 * // => { _tag: "Err", error: "MISSING" }
 * ```
 */
/* oxlint-disable no-explicit-any, no-unsafe-return, no-unsafe-type-assertion -- Required for overloaded return types in curried functions */
export const mapErr: ResultMapErr = dual(2, (result: ResultType<unknown, unknown>, fn: (error: unknown) => unknown) => {
  if (result._tag === "Ok") return result as any
  return err(fn(result.error)) as any
})
/* oxlint-enable no-explicit-any, no-unsafe-return, no-unsafe-type-assertion */

/**
 * Transform the success value and the error value of a Result in one step.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `mapBoth(result, { ok, err })`
 * - Data-last: `pipe(result, mapBoth({ ok, err }))`
 *
 * @param handlers - `ok` maps the success value, `err` maps the error value
 * @returns The mapped Result in data-first form, or a function that maps a Result in data-last form
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const label = Result.mapBoth(Result.err("missing"), {
 *   ok: (n: number) => n + 1,
 *   err: (msg) => msg.toUpperCase(),
 * })
 * // => { _tag: "Err", error: "MISSING" }
 * ```
 */
export const mapBoth: ResultMapBoth = dual(
  2,
  (
    result: ResultType<unknown, unknown>,
    handlers: { ok: (value: unknown) => unknown; err: (error: unknown) => unknown },
  ): ResultType<unknown, unknown> =>
    result._tag === "Ok" ? ok(handlers.ok(result.value)) : err(handlers.err(result.error)),
)

/**
 * Chain operations that return Results.
 * If the Result is an error, it passes through unchanged.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `flatMap(result, fn)`
 * - Data-last: `pipe(result, flatMap(fn))`
 *
 * @param fn - Function that takes a value and returns a Result
 * @returns The resulting Result in data-first form, or a function that flatMaps a Result in data-last form
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const input = Result.ok(2)
 * const dataFirst = Result.flatMap(input, (n) => Result.ok(n + 1))
 * // => { _tag: "Ok", value: 3 }
 *
 * const dataLast = Result.flatMap((n: number) => Result.ok(n + 1))(input)
 * // => { _tag: "Ok", value: 3 }
 * ```
 */
// oxlint-disable-next-line no-explicit-any, no-unsafe-return, no-unsafe-type-assertion -- Required for overloaded return types
export const flatMap: ResultFlatMap = dual(2, (result: ResultType<unknown, unknown>, fn: (value: unknown) => unknown) =>
  result._tag === "Ok" ? fn(result.value) : result,
)

/**
 * Perform a side effect on the success value without modifying the Result.
 * Useful for debugging, logging, or other side effects in a pipeline.
 * If the Result is an error, the function is not called.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `tap(result, fn)`
 * - Data-last: `pipe(result, tap(fn))`
 *
 * @param fn - Function to call with the success value (return value is ignored)
 * @returns The original Result in data-first form, or a function that taps a Result in data-last form
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * let seen = 0
 * const input = Result.ok(2)
 * const dataFirst = Result.tap(input, (n) => {
 *   seen = n
 * })
 * // => { _tag: "Ok", value: 2 }
 *
 * const dataLast = Result.tap((n: number) => {
 *   seen = n
 * })(input)
 * // => { _tag: "Ok", value: 2 }
 * ```
 */
/* oxlint-disable no-explicit-any, no-unsafe-return, no-unsafe-type-assertion -- Required for overloaded return types in curried functions */
export const tap: ResultTap = dual(2, (result: ResultType<unknown, unknown>, fn: (value: unknown) => unknown) => {
  if (result._tag === "Err") return result as any
  fn(result.value)
  return result as any
})
/* oxlint-enable no-explicit-any, no-unsafe-return, no-unsafe-type-assertion */

/**
 * Perform a side effect on the error value without modifying the Result.
 * If the Result is successful, the function is not called.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `tapErr(result, fn)`
 * - Data-last: `pipe(result, tapErr(fn))`
 *
 * @param fn - Function to call with the error value (return value is ignored)
 * @returns The original Result in data-first form, or a function that taps a Result in data-last form
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const logged = Result.tapErr(Result.err("missing"), (msg) => console.warn(msg))
 * // => { _tag: "Err", error: "missing" }
 * ```
 */
export const tapErr: ResultTapErr = dual(
  2,
  (result: ResultType<unknown, unknown>, fn: (error: unknown) => unknown): ResultType<unknown, unknown> => {
    if (result._tag === "Err") fn(result.error)
    return result
  },
)

/**
 * Recover from an error by providing an alternative Result.
 * If the Result is successful, it passes through unchanged.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `orElse(result, fn)`
 * - Data-last: `pipe(result, orElse(fn))`
 *
 * @param fn - Function that takes the error and returns an alternative Result
 * @returns The original or fallback Result in data-first form, or a function that recovers from an error in data-last form
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const input = Result.err("missing")
 * const dataFirst = Result.orElse(input, () => Result.ok(0))
 * // => { _tag: "Ok", value: 0 }
 *
 * const dataLast = Result.orElse(() => Result.ok(0))(input)
 * // => { _tag: "Ok", value: 0 }
 * ```
 */
// oxlint-disable-next-line no-explicit-any, no-unsafe-return, no-unsafe-type-assertion -- Required for overloaded return types
export const orElse: ResultOrElse = dual(2, (result: ResultType<unknown, unknown>, fn: (error: unknown) => unknown) =>
  result._tag === "Ok" ? result : fn(result.error),
)

/**
 * Filter a successful Result based on a predicate.
 * If the predicate returns false, converts the success to an error.
 * If the Result is already an error, it passes through unchanged.
 * A type guard predicate narrows the success type.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `filter(result, predicate, onFail)`
 * - Data-last: `pipe(result, filter(predicate, onFail))`
 *
 * @param predicate - Function that returns true to keep the value
 * @param onFail - Function that creates the error when predicate fails
 * @returns The filtered Result in data-first form, or a function that filters a Result in data-last form
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const input = Result.ok(3)
 * const dataFirst = Result.filter(input, (n) => n > 0, (n) => `${n} must be positive`)
 * // => { _tag: "Ok", value: 3 }
 *
 * const dataLast = Result.filter((n: number) => n > 0, (n) => `${n} must be positive`)(input)
 * // => { _tag: "Ok", value: 3 }
 * ```
 */
export const filter: ResultFilter = dual(
  3,
  (
    result: ResultType<unknown, unknown>,
    predicate: (value: unknown) => boolean,
    onFail: (value: unknown) => unknown,
  ) => {
    if (result._tag === "Err") return result
    return predicate(result.value) ? result : err(onFail(result.value))
  },
)

// ============================================================================
// Combinators
// ============================================================================

/**
 * Combine multiple Results into a single Result.
 * Supports both array and object inputs.
 *
 * - If all Results are ok, returns ok with all values
 * - If any Result is an error, returns the first error (short-circuits)
 *
 * Array literals infer tuple types, so `as const` is not required.
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const combined = Result.all([Result.ok(1), Result.ok(2)])
 * // => { _tag: "Ok", value: [1, 2] }
 * ```
 */
/* oxlint-disable no-explicit-any, no-unsafe-return, no-unsafe-member-access, strict-boolean-expressions, no-unsafe-type-assertion, no-unsafe-argument -- Required for handling union types in overloaded function */
export const all: ResultAll = (results: any): any => {
  if (Array.isArray(results)) {
    const values: unknown[] = []
    for (const result of results) {
      if (result._tag === "Err") return result
      values.push(result.value)
    }
    return ok(values)
  }

  const values: Record<string, unknown> = {}
  for (const [key, result] of Object.entries(results)) {
    const r = result as ResultType<unknown, unknown>
    if (r._tag === "Err") return result
    values[key] = r.value
  }
  return ok(values)
}
/* oxlint-enable no-explicit-any, no-unsafe-return, no-unsafe-member-access, strict-boolean-expressions, no-unsafe-type-assertion, no-unsafe-argument */

// ============================================================================
// Extraction
// ============================================================================

/**
 * Get the success value or a default value.
 * Prefer `Result.match` when the error branch needs domain-specific handling.
 * Use `unwrapOr` only when a fixed fallback is the intended behavior.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `unwrapOr(result, defaultValue)`
 * - Data-last: `pipe(result, unwrapOr(defaultValue))`
 *
 * The fallback type widens the result, so `unwrapOr(result, undefined)` returns `T | undefined`.
 *
 * @param defaultValue - Value to return if the Result is an error
 * @returns The unwrapped value in data-first form, or a function that unwraps a Result with a default in data-last form
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const input = Result.err("missing")
 * const dataFirst = Result.unwrapOr(input, 0)
 * // => 0
 *
 * const dataLast = Result.unwrapOr(0)(input)
 * // => 0
 * ```
 */
export const unwrapOr: ResultUnwrapOr = dual(2, <T, E, B>(result: ResultType<T, E>, defaultValue: B): T | B =>
  result._tag === "Ok" ? result.value : defaultValue,
)

/**
 * Get the success value or compute a value from the error.
 * Prefer `Result.match` when the success and error branches are both meaningful.
 * Use `unwrapOrElse` only when the error can be deliberately converted into a fallback value.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `unwrapOrElse(result, fn)`
 * - Data-last: `pipe(result, unwrapOrElse(fn))`
 *
 * @param fn - Function to compute a value from the error
 * @returns The unwrapped value in data-first form, or a function that unwraps a Result lazily in data-last form
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const input = Result.err("missing")
 * const dataFirst = Result.unwrapOrElse(input, () => 0)
 * // => 0
 *
 * const dataLast = Result.unwrapOrElse(() => 0)(input)
 * // => 0
 * ```
 */
export const unwrapOrElse: ResultUnwrapOrElse = dual(
  2,
  <T, E, B>(result: ResultType<T, E>, fn: (error: E) => B): T | B =>
    result._tag === "Ok" ? result.value : fn(result.error),
)

/**
 * Pattern match on a Result, handling both success and error cases.
 * This is the preferred terminal operation for application code because both
 * typed branches stay visible at the call site.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `match(result, { Ok: ..., Err: ... })`
 * - Data-last: `pipe(result, match({ Ok: ..., Err: ... }))`
 *
 * @param handlers - Object with `Ok` and `Err` handlers
 * @returns The handler result in data-first form, or a function that matches a Result in data-last form
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const input = Result.ok(2)
 * const dataFirst = Result.match(input, {
 *   Ok: (value) => `ok:${value}` ,
 *   Err: (error) => `err:${error}` ,
 * })
 * // => "ok:2"
 *
 * const dataLast = Result.match({
 *   Ok: (value: number) => `ok:${value}` ,
 *   Err: (error: string) => `err:${error}` ,
 * })(input)
 * // => "ok:2"
 * ```
 */
export const match: ResultMatch = dual(
  2,
  <T, E, U, V>(result: ResultType<T, E>, handlers: { Ok: (value: T) => U; Err: (error: E) => V }): U | V =>
    result._tag === "Ok" ? handlers.Ok(result.value) : handlers.Err(result.error),
)

// ============================================================================
// Error Boundary
// ============================================================================

/**
 * Wrap a function that might throw into a Result.
 * Captures synchronous throws with precise type inference.
 *
 * Can be called with a simple callback or an object with `try` and `catch`:
 * - Simple: `fromTry(() => riskyOp())` fails with a `ThrownError` whose `cause` is the thrown value
 * - Object: `fromTry({ try: () => riskyOp(), catch: (e) => mapError(e) })` fails with what `catch` returns
 *
 * A `catch` handler that throws is a defect: the throw escapes `fromTry`, and
 * becomes `Exit.Defect` under `Fx.run*`.
 *
 * @param fnOrOptions - Function that might throw, or object with `try` and `catch`
 * @returns A Result with the return value or the caught/mapped error
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const parsed = Result.fromTry(() => Number.parseInt("42", 10))
 * // => { _tag: "Ok", value: 42 }
 *
 * const invalid = Result.fromTry(() => JSON.parse("{"))
 * // => { _tag: "Err", error: ThrownError } with error.cause the SyntaxError
 * ```
 */
/* oxlint-disable no-explicit-any, no-unsafe-type-assertion -- Required for overloaded return type */
export const fromTry: ResultFromTry = (fnOrOptions: (() => unknown) | FromTryOptions<unknown, unknown>): any => {
  const fn = typeof fnOrOptions === "function" ? fnOrOptions : fnOrOptions.try
  const catchFn = typeof fnOrOptions === "function" ? (cause: unknown) => new ThrownError({ cause }) : fnOrOptions.catch
  const finallyFn = typeof fnOrOptions === "function" ? undefined : fnOrOptions.finally

  try {
    return ok(fn())
  } catch (e) {
    return err(catchFn(e))
  } finally {
    finallyFn?.()
  }
}
/* oxlint-enable no-explicit-any, no-unsafe-type-assertion */

// ============================================================================
// Conversions
// ============================================================================

/**
 * Convert a nullable value to a Result.
 * `null` and `undefined` become `Err(onNull())`, other values become `Ok(value)`.
 *
 * @param value - The value to convert
 * @param options - `onNull` creates the error for a missing value
 * @returns A Result with the non-nullable value or the missing-value error
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const port = Result.fromNullable(process.env.PORT, { onNull: () => "PORT is not set" })
 * // => Result<string, string>
 * ```
 */
export const fromNullable = <T, E>(value: T, options: { readonly onNull: () => E }): ResultType<NonNullable<T>, E> =>
  value === null || value === undefined ? err(options.onNull()) : ok(value)

/**
 * Convert a Result to an Option, dropping the error.
 * `Ok(value)` becomes `Some(value)`, `Err` becomes `None`.
 *
 * @param result - The Result to convert
 * @returns An Option with the success value, or `None`
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const value = Result.toOption(Result.err("missing"))
 * // => { _tag: "None" }
 * ```
 */
export const toOption = <T, E>(result: ResultType<T, E>): Option<T> =>
  result._tag === "Ok" ? some(result.value) : none()

/* oxlint-enable no-unsafe-type-assertion */
