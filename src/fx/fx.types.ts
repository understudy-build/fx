import type { Tag as ServiceTag } from "../service/service.ts"

// ============================================================================
// Service Request
// ============================================================================

/**
 * Unique symbol for Fx type identification.
 */
export const FxTypeId: unique symbol = Symbol.for("@understudy-build/fx/FxTypeId")
export type FxTypeId = typeof FxTypeId

/**
 * Fx<A, E, R> is the single public protocol for effectful computations.
 * Runtime suspension does not change the type or the generator used to compose it.
 *
 * @template A - Success value type
 * @template E - Error type
 * @template R - Requirements type (services needed)
 */
/**
 * Phantom channel markers. They carry `A`, `E` and `R` for inference and
 * variance only; at runtime the marker is an empty object.
 */
type Channels<out A, out E, out R> = {
  readonly _A?: A
  readonly _E?: E
  readonly _R?: R
}

export type Fx<out A, out E = never, out R = never> = {
  readonly [FxTypeId]: Channels<A, E, R>

  /**
   * All Fx values compose through ordinary generators. Promise adapters encode
   * suspension as internal runtime instructions, so it does not change the
   * public type or require async iterators.
   */
  [Symbol.iterator](): Generator<FxYield<E, R>, A, unknown>
}

/**
 * Extract the success type from an Fx.
 */
export type ValueOf<T> = T extends Fx<infer A, unknown, unknown> ? A : never

/**
 * Extract the error type from an Fx.
 */
export type ErrorOf<T> = T extends Fx<unknown, infer E, unknown> ? E : never

/**
 * Extract the requirements type from an Fx.
 */
export type RequirementsOf<T> = T extends Fx<unknown, unknown, infer R> ? R : never

// ============================================================================
// Core Fx Types
// ============================================================================

/**
 * The type yielded by Fx generators at runtime.
 *
 * This union represents what flows through generator yield points:
 * - E: Error values that propagate through the computation
 * - Fx<never, E, R>: failure values that implement Fx and yield themselves
 *   (`Result.err`, `Option.none`, tagged errors)
 * - ServiceTag<R>: service tags that the runtime resolves from context
 *
 * Effects that can succeed are composed with `yield*`, never yielded as values.
 *
 * Used for generator type annotations in Fx.gen(), Provide.layers(), and Layer implementations.
 */
export type FxYield<E, R> = E | Fx<never, E, R> | ServiceTag<unknown, R & string>

// ============================================================================
// Generator Types for Fx
// ============================================================================

/**
 * Generator type for Fx.gen.
 * Yields error Results or service tags, returns value of type A.
 */
export type FxGenerator<A, E, R> = Generator<FxYield<E, R>, A, unknown>
