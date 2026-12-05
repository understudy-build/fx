import type { Prettify, UnionToIntersection } from "../shared/type-utils.types.ts"
import type { Predicate as PredicateType, Refinement } from "./predicate.types.ts"

type PredicateInput<TPredicate> = TPredicate extends PredicateType<infer T> ? T : never

type PredicateInputIntersection<TPredicates extends readonly PredicateType<never>[]> = Prettify<
  UnionToIntersection<PredicateInput<TPredicates[number]>>
>

/* oxlint-disable no-explicit-any -- the widest refinement shape; `any` lets every input and guard type match */
type AnyRefinement = Refinement<any, any>

type GuardOf<TRefinement> = TRefinement extends ((value: any) => value is infer U) ? U : never
/* oxlint-enable no-explicit-any */

type IntersectInputs<TRefinements extends readonly unknown[]> = TRefinements extends readonly [
  infer Head,
  ...infer Rest,
]
  ? PredicateInput<Head> & IntersectInputs<Rest>
  : unknown

type IntersectGuards<TRefinements extends readonly unknown[]> = TRefinements extends readonly [
  infer Head,
  ...infer Rest,
]
  ? GuardOf<Head> & IntersectGuards<Rest>
  : unknown

type ContainsOptions = Readonly<{ case: "sensitive" | "insensitive" }>

const defaultContainsOptions: ContainsOptions = { case: "insensitive" }

/**
 * Negate a predicate.
 * Returns true when the original predicate returns false, and vice versa.
 * Negating a refinement `T -> U` narrows to `Exclude<T, U>`.
 *
 * @template T - The type being tested
 * @param predicate - The predicate to negate
 * @returns A new predicate that returns the opposite boolean
 *
 * @example
 * ```ts
 * import { Predicate } from "@understudy-build/fx"
 *
 * const isOdd = Predicate.not((n: number) => n % 2 === 0)
 * const result = isOdd(3)
 * // => true
 *
 * const isNotString = Predicate.not((value: string | number): value is string => typeof value === "string")
 * // => Refinement<string | number, number>
 * ```
 */
export function not<T, U extends T>(refinement: Refinement<T, U>): Refinement<T, Exclude<T, U>>
export function not<T>(predicate: PredicateType<T>): PredicateType<T>
export function not<T>(predicate: PredicateType<T>): PredicateType<T> {
  return (value: T): boolean => !predicate(value)
}

/**
 * Combine predicates with logical AND.
 * Returns true only when ALL predicates return true.
 * Short-circuits on first false (lazy evaluation).
 * When every argument is a refinement, the result narrows to the intersection of their guarded types.
 *
 * @template T - The type being tested
 * @param predicates - The predicates to combine
 * @returns A new predicate that returns true if all predicates pass
 *
 * @example
 * ```ts
 * import { Predicate } from "@understudy-build/fx"
 *
 * const isPositiveEven = Predicate.and<number>((n) => n > 0, (n) => n % 2 === 0)
 * const result = isPositiveEven(4)
 * // => true
 *
 * const isString = (value: unknown): value is string => typeof value === "string"
 * const isUserId = (value: string): value is `user_${string}` => value.startsWith("user_")
 * const isStringUserId = Predicate.and(isString, isUserId)
 * // => Refinement<string, `user_${string}`>
 * ```
 */
export function and<const TRefinements extends readonly [AnyRefinement, ...AnyRefinement[]]>(
  ...refinements: TRefinements
): Refinement<IntersectInputs<TRefinements>, IntersectInputs<TRefinements> & IntersectGuards<TRefinements>>
export function and<T>(...predicates: readonly PredicateType<T>[]): PredicateType<T>
export function and<const TPredicates extends readonly PredicateType<never>[]>(
  ...predicates: TPredicates
): PredicateType<PredicateInputIntersection<TPredicates>>
export function and(...predicates: readonly PredicateType<never>[]): PredicateType<never> {
  return (value: never): boolean => {
    for (const predicate of predicates) {
      if (!predicate(value)) return false
    }
    return true
  }
}

/**
 * Combine predicates with logical OR.
 * Returns true when ANY predicate returns true.
 * Short-circuits on first true (lazy evaluation).
 * When every argument is a refinement, the result narrows to the union of their guarded types.
 *
 * @template T - The type being tested
 * @param predicates - The predicates to combine
 * @returns A new predicate that returns true if any predicate passes
 *
 * @example
 * ```ts
 * import { Predicate } from "@understudy-build/fx"
 *
 * const isWeekend = Predicate.or<string>((day) => day === "sat", (day) => day === "sun")
 * const result = isWeekend("sun")
 * // => true
 *
 * const isString = (value: unknown): value is string => typeof value === "string"
 * const isNumber = (value: unknown): value is number => typeof value === "number"
 * const isStringOrNumber = Predicate.or(isString, isNumber)
 * // => Refinement<unknown, string | number>
 * ```
 */
export function or<const TRefinements extends readonly [AnyRefinement, ...AnyRefinement[]]>(
  ...refinements: TRefinements
): Refinement<IntersectInputs<TRefinements>, IntersectInputs<TRefinements> & GuardOf<TRefinements[number]>>
export function or<T>(...predicates: readonly PredicateType<T>[]): PredicateType<T>
export function or<const TPredicates extends readonly PredicateType<never>[]>(
  ...predicates: TPredicates
): PredicateType<PredicateInputIntersection<TPredicates>>
export function or(...predicates: readonly PredicateType<never>[]): PredicateType<never> {
  return (value: never): boolean => {
    for (const predicate of predicates) {
      if (predicate(value)) return true
    }
    return false
  }
}

/**
 * Create a predicate that tests if ALL elements in an array match.
 * Returns true for empty arrays (vacuous truth).
 *
 * @template T - The element type
 * @param predicate - The predicate to test each element
 * @returns A predicate that takes an array and returns true if all match
 *
 * @example
 * ```ts
 * import { Predicate } from "@understudy-build/fx"
 *
 * const allPositive = Predicate.every((n: number) => n > 0)
 * const result = allPositive([1, 2, 3])
 * // => true
 * ```
 */
export const every = <T>(predicate: PredicateType<T>): PredicateType<readonly T[]> => {
  return (arr: readonly T[]): boolean => arr.every(predicate)
}

/**
 * Create a predicate that tests if ANY element in an array matches.
 * Returns false for empty arrays.
 *
 * @template T - The element type
 * @param predicate - The predicate to test each element
 * @returns A predicate that takes an array and returns true if any match
 *
 * @example
 * ```ts
 * import { Predicate } from "@understudy-build/fx"
 *
 * const hasNegative = Predicate.any((n: number) => n < 0)
 * const result = hasNegative([1, -1, 3])
 * // => true
 * ```
 */
export const any = <T>(predicate: PredicateType<T>): PredicateType<readonly T[]> => {
  return (arr: readonly T[]): boolean => arr.some(predicate)
}

/**
 * Create a predicate that tests if NO elements in an array match.
 * Returns true for empty arrays (vacuous truth).
 * Equivalent to `not(any(predicate))`.
 *
 * @template T - The element type
 * @param predicate - The predicate that should NOT match any element
 * @returns A predicate that takes an array and returns true if none match
 *
 * @example
 * ```ts
 * import { Predicate } from "@understudy-build/fx"
 *
 * const noZero = Predicate.noneOf((n: number) => n === 0)
 * const result = noZero([1, 2, 3])
 * // => true
 * ```
 */
export const noneOf = <T>(predicate: PredicateType<T>): PredicateType<readonly T[]> => {
  return (arr: readonly T[]): boolean => !arr.some(predicate)
}

/**
 * Create a predicate from a constant boolean value.
 * Useful for testing or as a placeholder.
 *
 * @template T - The type (can be anything)
 * @param value - The constant boolean to return
 * @returns A predicate that always returns the given value
 *
 * @example
 * ```ts
 * import { Predicate } from "@understudy-build/fx"
 *
 * const always = Predicate.constant<number>(true)
 * const result = always(123)
 * // => true
 * ```
 */
export const constant = <T>(value: boolean): PredicateType<T> => {
  return (): boolean => value
}

/**
 * Create a predicate that checks strict equality.
 *
 * @template T - The type being compared
 * @param expected - The value to compare against
 * @returns A predicate that returns true if value === expected
 *
 * @example
 * ```ts
 * import { Predicate } from "@understudy-build/fx"
 *
 * const isReady = Predicate.equals("ready")
 * const result = isReady("ready")
 * // => true
 * ```
 */
export const equals = <T>(expected: T): PredicateType<T> => {
  return (value: T): boolean => value === expected
}
/**
 * Create a predicate that checks whether a string contains a substring.
 *
 * Matching is case-insensitive and locale-independent by default. Pass
 * `{ case: "sensitive" }` for exact matching. An empty substring matches every
 * string, in line with `String.prototype.includes`.
 *
 * @param substring - The text to find in each tested string
 * @param options - Matching behavior
 * @returns A predicate over the strings that may contain the substring
 *
 * @example
 * ```ts
 * import { Predicate } from "@understudy-build/fx"
 *
 * const containsConnection = Predicate.contains("connection refused")
 *
 * const result = containsConnection("Database CONNECTION REFUSED by host")
 * // => true
 * ```
 */
export const contains = (
  substring: string,
  options: ContainsOptions = defaultContainsOptions,
): PredicateType<string> => {
  if (options.case === "sensitive") {
    return (value: string): boolean => value.includes(substring)
  }

  const normalizedSubstring = substring.toLowerCase()
  return (value: string): boolean => value.toLowerCase().includes(normalizedSubstring)
}
