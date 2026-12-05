import type { Fx } from "../fx/fx.types.ts"
import type { Pipeable } from "../shared/pipeable.ts"
import type { SyncCallback } from "../shared/type-utils.types.ts"

/* oxlint-disable no-unsafe-type-assertion -- Option types expose Fx phantom channels through compile-time-only marker fields. */

// ============================================================================
// NoSuchElementError
// ============================================================================

/**
 * Error thrown when attempting to access a value from None.
 * Used as the error type when Option is yielded in Fx.gen().
 *
 * When you yield* Option.none() in Fx.gen(), the computation short-circuits
 * with this error, which becomes part of the error union type.
 *
 * This is the typed error channel for `Option.none()` in Fx computations.
 */
export class NoSuchElementError extends Error {
  readonly _tag = "NoSuchElementError"

  constructor() {
    super("Option is None - no element present")
    this.name = "NoSuchElementError"
  }
}

// ============================================================================
// Option Variant Types
// ============================================================================

/**
 * Represents an Option with a value.
 */
type Some<T> = {
  readonly _tag: "Some"
  readonly value: T
}

/**
 * Represents an Option with no value.
 */
type None = {
  readonly _tag: "None"
}

// ============================================================================
// Option Type
// ============================================================================

/**
 * A discriminated union representing either a value (Some) or absence (None).
 * Uses _tag discriminator for unified API compatibility.
 * Compatible with ts-pattern for exhaustive matching.
 *
 * Implements Fx protocol: Option<T> is Fx<T, NoSuchElementError, never>
 * - Yielding Some in Fx.gen() returns the value
 * - Yielding None in Fx.gen() short-circuits with NoSuchElementError
 *
 * When yielded in a generator, yields NoSuchElementError
 * for proper type inference in both gen() and Fx.gen().
 */
export type Option<T> = (Some<T> | None) &
  Fx<T, NoSuchElementError> &
  Pipeable & {
    [Symbol.iterator](): Generator<NoSuchElementError, T, unknown>
  }

/**
 * Return type of the synchronous `fromTry` boundary.
 * Promise values remain values inside the Option.
 */
export type FromTryReturn<T> = Option<T>

// ============================================================================
// All/Combine types
// ============================================================================

/**
 * Extract the value type from an Option.
 * Uses structural matching to extract the value type from the Some branch.
 */
type OptionValue<O> = O extends { readonly _tag: "Some"; readonly value: infer T } ? T : never

/**
 * Type for all(). A `const` type parameter infers array literals as tuples,
 * so `as const` is not required.
 */
export type OptionAll = {
  <const T extends readonly Option<unknown>[]>(options: T): Option<{ -readonly [K in keyof T]: OptionValue<T[K]> }>

  // Object form
  <T extends Record<string, Option<unknown>>>(options: T): Option<{ -readonly [K in keyof T]: OptionValue<T[K]> }>
}

// ============================================================================
// Function Interfaces for improved pipe inference
// ============================================================================

/**
 * Interface for flatMap - using method syntax improves generic inference in pipe chains.
 * Supports both data-first and data-last (curried) calling styles via dual().
 * Note: Async overload must come first for proper overload resolution.
 */
export type OptionFlatMap = {
  <A, B>(option: Option<A>, fn: (value: A) => Option<B>): Option<B>
  <A, B>(fn: (value: A) => Option<B>): (option: Option<A>) => Option<B>
}

/**
 * Interface for map function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 * Note: Async overload must come first for proper overload resolution.
 */
export type OptionMap = {
  <A, B>(option: Option<A>, fn: (value: A) => B): Option<B>
  <A, B>(fn: (value: A) => B): (option: Option<A>) => Option<B>
}

/* oxlint-enable no-unsafe-type-assertion */

/**
 * Interface for tap function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 */
export type OptionTap = {
  <A, Fn extends (value: A) => unknown>(option: Option<A>, fn: SyncCallback<Fn>): Option<A>
  <A, Fn extends (value: A) => unknown>(fn: SyncCallback<Fn>): (option: Option<A>) => Option<A>
}

/**
 * Interface for orElse function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 * Note: Async overload must come first for proper overload resolution.
 */
export type OptionOrElse = {
  <A, B>(option: Option<A>, fn: () => Option<B>): Option<A | B>
  <A, B>(fn: () => Option<B>): (option: Option<A>) => Option<A | B>
}

/**
 * Interface for filter function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 */
export type OptionFilter = {
  // Data-first overloads
  <A, B extends A>(option: Option<A>, refinement: (value: A) => value is B): Option<B>
  <A>(option: Option<A>, predicate: (value: A) => boolean): Option<A>
  // Data-last overloads (curried for pipe)
  <A, B extends A>(refinement: (value: A) => value is B): (option: Option<A>) => Option<B>
  <A>(predicate: (value: A) => boolean): (option: Option<A>) => Option<A>
}

/**
 * Interface for unwrapOr function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 * The fallback type widens the returned type.
 */
export type OptionUnwrapOr = {
  // Data-first overload
  <T, B>(option: Option<T>, defaultValue: B): T | B
  // Data-last overload (curried for pipe)
  <B>(defaultValue: B): <T>(option: Option<T>) => T | B
}

/**
 * Interface for unwrapOrElse function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 */
export type OptionUnwrapOrElse = {
  // Data-first overload
  <T, B>(option: Option<T>, fn: () => B): T | B
  // Data-last overload (curried for pipe)
  <B>(fn: () => B): <T>(option: Option<T>) => T | B
}

/**
 * Interface for match function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 */
export type OptionMatch = {
  // Data-first overload
  <T, U, V>(option: Option<T>, handlers: { Some: (value: T) => U; None: () => V }): U | V
  // Data-last overload (curried for pipe)
  <T, U, V>(handlers: { Some: (value: T) => U; None: () => V }): (option: Option<T>) => U | V
}
