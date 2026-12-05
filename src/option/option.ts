/**
 * Optional value primitives for modeling presence (`Some`) and absence (`None`).
 *
 * **Mental model**
 * - `Option<A>` is either a value or no value.
 * - Prefer `Option` when missing data is expected and not exceptional.
 *
 * **Common tasks**
 * - Construct with `Option.some`, `Option.none`, `Option.fromNullable`.
 * - Transform with `Option.map`, `Option.flatMap`, `Option.filter`.
 * - Extract with `Option.unwrapOr`, `Option.toUndefined`, `Option.match`.
 * - Convert to a Result with `Option.toResult`.
 *
 * **Gotchas**
 * - `Option.none` short-circuits in `Fx.gen`.
 * - Use `Option.match` for exhaustive branch handling.
 *
 * **Quickstart**
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const name = Option.fromNullable("Ada")
 * const upper = Option.map(name, (value) => value.toUpperCase())
 * ```
 *
 * @module
 */
import { err, ok } from "../result/result.constructors.ts"
import type { Result } from "../result/result.types.ts"
import { dual } from "../shared/dual.ts"
import { none, some } from "./option.constructors.ts"
import { NoSuchElementError as NoSuchElementErrorCtor } from "./option.types.ts"
import type {
  Option as OptionType,
  OptionAll,
  OptionFlatMap,
  OptionMap,
  OptionMatch,
  OptionTap,
  OptionOrElse,
  OptionFilter,
  OptionUnwrapOr,
  OptionUnwrapOrElse,
  FromTryReturn,
} from "./option.types.ts"

/**
 * Re-exported error type used when yielding `Option.none()` in `Fx.gen`.
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const error = new Option.NoSuchElementError()
 * // => error.name === "NoSuchElementError"
 * ```
 */
export const NoSuchElementError = NoSuchElementErrorCtor

/**
 * Re-exported `NoSuchElementError` instance type.
 *
 * @example
 * ```ts
 * import type { Option } from "@understudy-build/fx"
 *
 * type Example = Option.NoSuchElementError
 * ```
 */
export type NoSuchElementError = InstanceType<typeof NoSuchElementErrorCtor>

/**
 * Re-exported `Option` type.
 *
 * @example
 * ```ts
 * import type { Option } from "@understudy-build/fx"
 *
 * type Example = Option.Option<unknown>
 * ```
 */
export type Option<T> = OptionType<T>

/* oxlint-disable no-unsafe-type-assertion -- Option runtime values carry erased Fx phantom channels that require explicit marker assertions. */

// ============================================================================
// Constructors
// ============================================================================

export { none, some } from "./option.constructors.ts"

// ============================================================================
// Type Guards
// ============================================================================

/**
 * Check if an Option has a value.
 *
 * @param option - The Option to check
 * @returns true if the Option is some
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const value = Option.isSome(Option.some(1))
 * // => true
 * ```
 */
export const isSome = <T>(option: OptionType<T>): option is Extract<OptionType<T>, { _tag: "Some" }> =>
  option._tag === "Some"

/**
 * isNone utility.
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const value = Option.isNone(Option.none())
 * // => true
 * ```
 */
export const isNone = <T>(option: OptionType<T>): option is Extract<OptionType<T>, { _tag: "None" }> =>
  option._tag === "None"

// ============================================================================
// Transformations (curried for pipe)
// ============================================================================

/**
 * Transform the value of an Option.
 * If the Option is none, it passes through unchanged.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `map(option, fn)`
 * - Data-last: `pipe(option, map(fn))`
 *
 * @param fn - Function that transforms the contained value
 * @returns The mapped Option in data-first form, or a function that maps an Option in data-last form
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const input = Option.some(2)
 * const dataFirst = Option.map(input, (n) => n + 1)
 * // => { _tag: "Some", value: 3 }
 *
 * const dataLast = Option.map((n: number) => n + 1)(input)
 * // => { _tag: "Some", value: 3 }
 * ```
 */
/* oxlint-disable no-explicit-any, no-unsafe-return, no-unsafe-type-assertion -- Required for overloaded return types in curried functions */
export const map: OptionMap = dual(2, (option: OptionType<unknown>, fn: (value: unknown) => unknown) => {
  if (option._tag === "None") return option as any
  return some(fn(option.value)) as any
})
/* oxlint-enable no-explicit-any, no-unsafe-return, no-unsafe-type-assertion */

/**
 * Chain operations that return Options.
 * If the Option is none, it passes through unchanged.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `flatMap(option, fn)`
 * - Data-last: `pipe(option, flatMap(fn))`
 *
 * @param fn - Function that takes a value and returns an Option
 * @returns The resulting Option in data-first form, or a function that flatMaps an Option in data-last form
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const input = Option.some(2)
 * const dataFirst = Option.flatMap(input, (n) => Option.some(n + 1))
 * // => { _tag: "Some", value: 3 }
 *
 * const dataLast = Option.flatMap((n: number) => Option.some(n + 1))(input)
 * // => { _tag: "Some", value: 3 }
 * ```
 */
// oxlint-disable-next-line no-explicit-any, no-unsafe-return, no-unsafe-type-assertion -- Required for overloaded return types
export const flatMap: OptionFlatMap = dual(2, (option: OptionType<unknown>, fn: (value: unknown) => unknown) =>
  option._tag === "Some" ? fn(option.value) : option,
)

/**
 * Perform a side effect on the value without modifying the Option.
 * Useful for debugging, logging, or other side effects in a pipeline.
 * If the Option is none, the function is not called.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `tap(option, fn)`
 * - Data-last: `pipe(option, tap(fn))`
 *
 * @param fn - Function to call with the value (return value is ignored)
 * @returns The original Option in data-first form, or a function that taps an Option in data-last form
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * let seen = 0
 * const input = Option.some(2)
 * const dataFirst = Option.tap(input, (n) => {
 *   seen = n
 * })
 * // => { _tag: "Some", value: 2 }
 *
 * const dataLast = Option.tap((n: number) => {
 *   seen = n
 * })(input)
 * // => { _tag: "Some", value: 2 }
 * ```
 */
/* oxlint-disable no-explicit-any, no-unsafe-return, no-unsafe-type-assertion -- Required for overloaded return types in curried functions */
export const tap: OptionTap = dual(2, (option: OptionType<unknown>, fn: (value: unknown) => unknown) => {
  if (option._tag === "None") return option as any
  fn(option.value)
  return option as any
})
/* oxlint-enable no-explicit-any, no-unsafe-return, no-unsafe-type-assertion */

/**
 * Recover from none by providing an alternative Option.
 * If the Option is some, it passes through unchanged.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `orElse(option, fn)`
 * - Data-last: `pipe(option, orElse(fn))`
 *
 * @param fn - Function that returns an alternative Option
 * @returns The original or fallback Option in data-first form, or a function that recovers from none in data-last form
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const input = Option.none<number>()
 * const dataFirst = Option.orElse(input, () => Option.some(0))
 * // => { _tag: "Some", value: 0 }
 *
 * const dataLast = Option.orElse(() => Option.some(0))(input)
 * // => { _tag: "Some", value: 0 }
 * ```
 */
// oxlint-disable-next-line no-explicit-any, no-unsafe-return, no-unsafe-type-assertion -- Required for overloaded return types
export const orElse: OptionOrElse = dual(2, (option: OptionType<unknown>, fn: () => unknown) =>
  option._tag === "Some" ? option : fn(),
)

/**
 * Filter an Option based on a predicate.
 * If the predicate returns false, converts to none.
 * If the Option is already none, it passes through unchanged.
 * A type guard predicate narrows the value type.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `filter(option, predicate)`
 * - Data-last: `pipe(option, filter(predicate))`
 *
 * @param predicate - Function that returns true to keep the value
 * @returns The filtered Option in data-first form, or a function that filters an Option in data-last form
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const input = Option.some(3)
 * const dataFirst = Option.filter(input, (n) => n > 0)
 * // => { _tag: "Some", value: 3 }
 *
 * const dataLast = Option.filter((n: number) => n > 0)(input)
 * // => { _tag: "Some", value: 3 }
 * ```
 */
export const filter: OptionFilter = dual(2, (option: OptionType<unknown>, predicate: (value: unknown) => boolean) => {
  if (option._tag === "None") return option
  return predicate(option.value) ? option : none()
})

// ============================================================================
// Combinators
// ============================================================================

/**
 * Combine multiple Options into a single Option.
 * Supports both array and object inputs.
 *
 * - If all Options are some, returns some with all values
 * - If any Option is none, returns none (short-circuits)
 *
 * Array literals infer tuple types, so `as const` is not required.
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const combined = Option.all([Option.some(1), Option.some(2)])
 * // => { _tag: "Some", value: [1, 2] }
 * ```
 */
/* oxlint-disable no-explicit-any, no-unsafe-return, no-unsafe-member-access, strict-boolean-expressions, no-unsafe-type-assertion, no-unsafe-argument -- Required for handling union types in overloaded function */
export const all: OptionAll = (options: any): any => {
  if (Array.isArray(options)) {
    const values: unknown[] = []
    for (const option of options) {
      if (option._tag === "None") return option
      values.push(option.value)
    }
    return some(values)
  }

  const values: Record<string, unknown> = {}
  for (const [key, option] of Object.entries(options)) {
    const o = option as OptionType<unknown>
    if (o._tag === "None") return option
    values[key] = o.value
  }
  return some(values)
}
/* oxlint-enable no-explicit-any, no-unsafe-return, no-unsafe-member-access, strict-boolean-expressions, no-unsafe-type-assertion */

// ============================================================================
// Extraction
// ============================================================================

/**
 * Get the value or a default value.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `unwrapOr(option, defaultValue)`
 * - Data-last: `pipe(option, unwrapOr(defaultValue))`
 *
 * The fallback type widens the result, so `unwrapOr(option, undefined)` returns `T | undefined`.
 *
 * @param defaultValue - Value to return if the Option is none
 * @returns The unwrapped value in data-first form, or a function that unwraps an Option with a default in data-last form
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const input = Option.none<number>()
 * const dataFirst = Option.unwrapOr(input, 0)
 * // => 0
 *
 * const dataLast = Option.unwrapOr(0)(input)
 * // => 0
 * ```
 */
export const unwrapOr: OptionUnwrapOr = dual(2, <T, B>(option: OptionType<T>, defaultValue: B): T | B =>
  option._tag === "Some" ? option.value : defaultValue,
)

/**
 * Get the value or compute a value.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `unwrapOrElse(option, fn)`
 * - Data-last: `pipe(option, unwrapOrElse(fn))`
 *
 * @param fn - Function to compute a value
 * @returns The unwrapped value in data-first form, or a function that unwraps an Option lazily in data-last form
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const input = Option.none<number>()
 * const dataFirst = Option.unwrapOrElse(input, () => 0)
 * // => 0
 *
 * const dataLast = Option.unwrapOrElse(() => 0)(input)
 * // => 0
 * ```
 */
export const unwrapOrElse: OptionUnwrapOrElse = dual(2, <T, B>(option: OptionType<T>, fn: () => B): T | B =>
  option._tag === "Some" ? option.value : fn(),
)

/**
 * Pattern match on an Option, handling both some and none cases.
 *
 * Supports both data-first and data-last calling styles:
 * - Data-first: `match(option, { Some: ..., None: ... })`
 * - Data-last: `pipe(option, match({ Some: ..., None: ... }))`
 *
 * @param handlers - Object with `Some` and `None` handlers
 * @returns The handler result in data-first form, or a function that matches an Option in data-last form
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const input = Option.some(2)
 * const dataFirst = Option.match(input, {
 *   Some: (value) => `some:${value}` ,
 *   None: () => "none" ,
 * })
 * // => "some:2"
 *
 * const dataLast = Option.match({
 *   Some: (value: number) => `some:${value}` ,
 *   None: () => "none" ,
 * })(input)
 * // => "some:2"
 * ```
 */
export const match: OptionMatch = dual(
  2,
  <T, U, V>(option: OptionType<T>, handlers: { Some: (value: T) => U; None: () => V }): U | V =>
    option._tag === "Some" ? handlers.Some(option.value) : handlers.None(),
)

// ============================================================================
// Conversions
// ============================================================================

/**
 * Convert a nullable value to an Option.
 * `null` and `undefined` become `Option.none()`, other values become `Option.some(value)`.
 * The return type narrows to `Option<NonNullable<T>>`.
 *
 * @param value - The value to convert
 * @returns An Option
 *
 * @example
 * ```ts
 * fromNullable(42) // { _tag: "Some", value: 42 }
 * fromNullable(null) // { _tag: "None" }
 * fromNullable(undefined) // { _tag: "None" }
 *
 * const maybeName = "Alice" as string | undefined
 * const option = fromNullable(maybeName) // Option<string>
 * ```
 */
const isNonNullable = <T>(value: T): value is NonNullable<T> => value !== null && value !== undefined

/**
 * fromNullable utility.
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const value = Option.fromNullable("Ada")
 * // => { _tag: "Some", value: "Ada" }
 * ```
 */
export const fromNullable = <T>(value: T): OptionType<NonNullable<T>> => (isNonNullable(value) ? some(value) : none())

/**
 * Convert an Option to a Result.
 * `Some(value)` becomes `Ok(value)`, `None` becomes `Err(onNone())`.
 *
 * @param option - The Option to convert
 * @param options - `onNone` creates the error for an absent value
 * @returns A Result with the present value or the absence error
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const user = Option.toResult(Option.none<string>(), { onNone: () => "user not found" })
 * // => { _tag: "Err", error: "user not found" }
 * ```
 */
export const toResult = <T, E>(option: OptionType<T>, options: { readonly onNone: () => E }): Result<T, E> =>
  option._tag === "Some" ? ok(option.value) : err(options.onNone())

/**
 * Convert an Option to its value or `undefined`.
 *
 * @param option - The Option to convert
 * @returns The present value, or `undefined` for `None`
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const name = Option.toUndefined(Option.none<string>())
 * // => undefined
 * ```
 */
export const toUndefined = <T>(option: OptionType<T>): T | undefined =>
  option._tag === "Some" ? option.value : undefined

/**
 * Wrap a function that might throw into an Option.
 * Captures synchronous throws with precise type inference.
 *
 * Promise values are treated as ordinary successful values. Rejections are not
 * captured; use `Fx.tryPromise` when Promise rejection belongs in an error channel.
 *
 * @param fn - Synchronous function that might throw
 * @returns An Option with the return value or none
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const parsed = Option.fromTry(() => Number.parseInt("42", 10))
 * // => { _tag: "Some", value: 42 }
 * ```
 */
/* oxlint-disable no-explicit-any, no-unsafe-type-assertion -- Required for conditional return type */
export const fromTry = <T>(fn: () => T): FromTryReturn<T> => {
  try {
    return some(fn())
  } catch {
    return none()
  }
}

/* oxlint-enable no-unsafe-type-assertion */
