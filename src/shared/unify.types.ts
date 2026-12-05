// ============================================================================
// Unify - Simplify unions of the same container type
// ============================================================================

import type { Fx } from "../fx/fx.types.ts"
import type { Option } from "../option/option.types.ts"
import type { Result } from "../result/result.types.ts"

/**
 * Unify Option unions: Option<A> | Option<B> => Option<A | B>
 */
export type UnifyOption<T> = [T] extends [Option<infer A>] ? Option<A> : never

/**
 * Unify Result unions: Result<A, E1> | Result<B, E2> => Result<A | B, E1 | E2>
 */
export type UnifyResult<T> = [T] extends [Result<infer A, infer E>] ? Result<A, E> : never

/**
 * Unify Fx unions: Fx<A1, E1, R1> | Fx<A2, E2, R2> => Fx<A1 | A2, E1 | E2, R1 | R2>
 */
export type UnifyFx<T> = [T] extends [Fx<infer A, infer E, infer R>] ? Fx<A, E, R> : never

/**
 * Master Unify dispatcher - detects the container type and applies appropriate unification
 */
export type Unify<T> = [T] extends [Option<unknown>]
  ? UnifyOption<T>
  : [T] extends [Result<unknown, unknown>]
    ? UnifyResult<T>
    : [T] extends [Fx<unknown, unknown, unknown>]
      ? UnifyFx<T>
      : T
