import type { Fx } from "../fx/fx.types.ts"
import type { Pipeable } from "../shared/pipeable.ts"
import type { Err, Ok, SyncCallback } from "../shared/type-utils.types.ts"
import type { ThrownError } from "./result.thrown-error.ts"

// ============================================================================
// Result Type
// ============================================================================

/**
 * A discriminated union representing either a successful result or an error.
 * Uses _tag discriminator for unified API compatibility.
 * Compatible with ts-pattern for exhaustive matching.
 * Implements Fx protocol with R = never (no service requirements).
 * When yielded in a generator, an `Err` yields itself and an `Ok` returns its value.
 */
export type Result<T, E> = (Ok<T> | Err<E>) &
  Fx<T, E> &
  Pipeable & {
    [Symbol.iterator](): Generator<Result<never, E>, T, unknown>
  }

/**
 * Options for the object form of `fromTry`.
 * Allows specifying a custom error mapping function.
 */
export type FromTryOptions<T, E> = {
  try: () => T
  catch: (error: unknown) => E
  finally?: () => void
}

/**
 * Overloaded type for `fromTry`.
 * The callback form fails with a `ThrownError` holding the thrown value; the
 * object form fails with whatever its `catch` returns.
 */
export type ResultFromTry = {
  <T, E>(options: FromTryOptions<T, E>): Result<T, E>
  <T>(fn: () => T): Result<T, ThrownError>
}

// ============================================================================
// All/Combine types
// ============================================================================

/**
 * Extract the success type from a Result.
 * Uses structural matching to extract the value type from the Ok branch.
 */
type ResultValue<R> = R extends { readonly _tag: "Ok"; readonly value: infer T } ? T : never

/**
 * Extract the error type from a Result.
 * Uses structural matching to extract the error type from the Err branch.
 */
type ResultError<R> = R extends { readonly _tag: "Err"; readonly error: infer E } ? E : never

/**
 * Type for all(). A `const` type parameter infers array literals as tuples,
 * so `as const` is not required.
 */
export type ResultAll = {
  <const T extends readonly Result<unknown, unknown>[]>(
    results: T,
  ): Result<{ -readonly [K in keyof T]: ResultValue<T[K]> }, ResultError<T[number]>>

  // Object form
  <T extends Record<string, Result<unknown, unknown>>>(
    results: T,
  ): Result<{ -readonly [K in keyof T]: ResultValue<T[K]> }, ResultError<T[keyof T]>>
}

// ============================================================================
// Function Interfaces for improved pipe inference
// ============================================================================

/**
 * Interface for flatMap - using method syntax improves generic inference in pipe chains.
 * Supports both data-first and data-last (curried) calling styles via dual().
 * Note: Async overload must come first for proper overload resolution.
 */
export type ResultFlatMap = {
  <A, E, B, E2>(result: Result<A, E>, fn: (value: A) => Result<B, E2>): Result<B, E | E2>
  <A, B, E2>(fn: (value: A) => Result<B, E2>): <E>(result: Result<A, E>) => Result<B, E | E2>
}

/**
 * Interface for map function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 * Note: Async overload must come first for proper overload resolution.
 */
export type ResultMap = {
  <A, E, B>(result: Result<A, E>, fn: (value: A) => B): Result<B, E>
  <A, B>(fn: (value: A) => B): <E>(result: Result<A, E>) => Result<B, E>
}

/**
 * Interface for mapErr function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 * Note: Async overload must come first for proper overload resolution.
 */
export type ResultMapErr = {
  <A, E1, E2>(result: Result<A, E1>, fn: (error: E1) => E2): Result<A, E2>
  <E1, E2>(fn: (error: E1) => E2): <A>(result: Result<A, E1>) => Result<A, E2>
}

/**
 * Interface for mapBoth function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 */
export type ResultMapBoth = {
  <A, E1, B, E2>(result: Result<A, E1>, handlers: { ok: (value: A) => B; err: (error: E1) => E2 }): Result<B, E2>
  <A, E1, B, E2>(handlers: { ok: (value: A) => B; err: (error: E1) => E2 }): (result: Result<A, E1>) => Result<B, E2>
}

/**
 * Interface for tapErr function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 */
export type ResultTapErr = {
  <A, E, Fn extends (error: E) => unknown>(result: Result<A, E>, fn: SyncCallback<Fn>): Result<A, E>
  <E, Fn extends (error: E) => unknown>(fn: SyncCallback<Fn>): <A>(result: Result<A, E>) => Result<A, E>
}

/**
 * Interface for tap function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 */
export type ResultTap = {
  <A, E, Fn extends (value: A) => unknown>(result: Result<A, E>, fn: SyncCallback<Fn>): Result<A, E>
  <A, Fn extends (value: A) => unknown>(fn: SyncCallback<Fn>): <E>(result: Result<A, E>) => Result<A, E>
}

/**
 * Interface for orElse function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 * Note: Async overload must come first for proper overload resolution.
 */
export type ResultOrElse = {
  <A, E1, A2, E2>(result: Result<A, E1>, fn: (error: E1) => Result<A2, E2>): Result<A | A2, E2>
  <E1, A2, E2>(fn: (error: E1) => Result<A2, E2>): <A>(result: Result<A, E1>) => Result<A | A2, E2>
}

/**
 * Interface for filter function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 */
export type ResultFilter = {
  // Data-first overloads
  <A, B extends A, E, E2>(
    result: Result<A, E>,
    refinement: (value: A) => value is B,
    onFail: (value: A) => E2,
  ): Result<B, E | E2>
  <A, E, E2>(result: Result<A, E>, predicate: (value: A) => boolean, onFail: (value: A) => E2): Result<A, E | E2>
  // Data-last overloads (curried for pipe)
  <A, B extends A, E2>(
    refinement: (value: A) => value is B,
    onFail: (value: A) => E2,
  ): <E>(result: Result<A, E>) => Result<B, E | E2>
  <A, E2>(predicate: (value: A) => boolean, onFail: (value: A) => E2): <E>(result: Result<A, E>) => Result<A, E | E2>
}

/**
 * Interface for unwrapOr function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 * The fallback type widens the returned type.
 */
export type ResultUnwrapOr = {
  // Data-first overload
  <T, E, B>(result: Result<T, E>, defaultValue: B): T | B
  // Data-last overload (curried for pipe)
  <B>(defaultValue: B): <T, E>(result: Result<T, E>) => T | B
}

/**
 * Interface for unwrapOrElse function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 */
export type ResultUnwrapOrElse = {
  // Data-first overload
  <T, E, B>(result: Result<T, E>, fn: (error: E) => B): T | B
  // Data-last overload (curried for pipe)
  <E, B>(fn: (error: E) => B): <T>(result: Result<T, E>) => T | B
}

/**
 * Interface for match function.
 * Supports both data-first and data-last (curried) calling styles via dual().
 */
export type ResultMatch = {
  // Data-first overload
  <T, E, U, V>(result: Result<T, E>, handlers: { Ok: (value: T) => U; Err: (error: E) => V }): U | V
  // Data-last overload (curried for pipe)
  <T, E, U, V>(handlers: { Ok: (value: T) => U; Err: (error: E) => V }): (result: Result<T, E>) => U | V
}
