/**
 * Data-first function composition utilities.
 *
 * **Mental model**
 * - `pipe(value, fn1, fn2...)` applies functions left-to-right.
 * - Preserves exact return types across synchronous transformations.
 *
 * **Common tasks**
 * - Build readable transformation pipelines.
 * - Pass Promise values explicitly when a pipeline owns a Promise boundary.
 *
 * **Gotchas**
 * - The first argument is always the input value.
 * - Promise values are ordinary values and are never awaited implicitly.
 * - For point-free composition, use `flow`.
 *
 * **Quickstart**
 *
 * @example
 * ```ts
 * import { pipe } from "@understudy-build/fx"
 *
 * const result = pipe(2, (n) => n + 1, (n) => n * 2)
 * ```
 *
 * @module
 */
import type { λ } from "../shared/lambda.types.ts"
import { flow } from "./flow.ts"
import type { PipeReturn } from "./pipe.types.ts"

/**
 * Like `flow` but takes an argument as its first parameter and invokes the pipe
 * with it.
 *
 * Note: unlike in `flow`, the first function of the pipe must take exactly one
 * argument.
 *
 * Type inference: This function provides automatic type inference for chains of
 * 1-15 functions. Each function's parameter type is automatically inferred from
 * the previous function's return type. For chains longer than 15 functions,
 * types must be explicitly specified.
 *
 * Promise values are not awaited. A following function must explicitly accept
 * the Promise returned by the previous function.
 *
 * @see {@link flow} for point-free function composition (returns a function)
 *
 * @example
 * ```ts
 * import { pipe } from "@understudy-build/fx"
 *
 * const result = pipe(2, (n) => n + 1, (n) => n * 3)
 * // => 9
 * ```
 */
// 1 function
export function pipe<A, B>(arg: A, f1: (arg: A) => B): PipeReturn<[typeof f1], A>
// 2 functions
export function pipe<A, B, C>(arg: A, f1: (arg: A) => B, f2: (arg: B) => C): PipeReturn<[typeof f1, typeof f2], A>
// 3 functions
export function pipe<A, B, C, D>(
  arg: A,
  f1: (arg: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
): PipeReturn<[typeof f1, typeof f2, typeof f3], A>
// 4 functions
export function pipe<A, B, C, D, E>(
  arg: A,
  f1: (arg: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
): PipeReturn<[typeof f1, typeof f2, typeof f3, typeof f4], A>
// 5 functions
export function pipe<A, B, C, D, E, F>(
  arg: A,
  f1: (arg: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
): PipeReturn<[typeof f1, typeof f2, typeof f3, typeof f4, typeof f5], A>
// 6 functions
export function pipe<A, B, C, D, E, F, G>(
  arg: A,
  f1: (arg: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
): PipeReturn<[typeof f1, typeof f2, typeof f3, typeof f4, typeof f5, typeof f6], A>
// 7 functions
export function pipe<A, B, C, D, E, F, G, H>(
  arg: A,
  f1: (arg: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
  f7: (arg: G) => H,
): PipeReturn<[typeof f1, typeof f2, typeof f3, typeof f4, typeof f5, typeof f6, typeof f7], A>
// 8 functions
export function pipe<A, B, C, D, E, F, G, H, I>(
  arg: A,
  f1: (arg: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
  f7: (arg: G) => H,
  f8: (arg: H) => I,
): PipeReturn<[typeof f1, typeof f2, typeof f3, typeof f4, typeof f5, typeof f6, typeof f7, typeof f8], A>
// 9 functions
export function pipe<A, B, C, D, E, F, G, H, I, J>(
  arg: A,
  f1: (arg: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
  f7: (arg: G) => H,
  f8: (arg: H) => I,
  f9: (arg: I) => J,
): PipeReturn<[typeof f1, typeof f2, typeof f3, typeof f4, typeof f5, typeof f6, typeof f7, typeof f8, typeof f9], A>
// 10 functions
export function pipe<A, B, C, D, E, F, G, H, I, J, K>(
  arg: A,
  f1: (arg: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
  f7: (arg: G) => H,
  f8: (arg: H) => I,
  f9: (arg: I) => J,
  f10: (arg: J) => K,
): PipeReturn<
  [typeof f1, typeof f2, typeof f3, typeof f4, typeof f5, typeof f6, typeof f7, typeof f8, typeof f9, typeof f10],
  A
>
// 11 functions
export function pipe<A, B, C, D, E, F, G, H, I, J, K, L>(
  arg: A,
  f1: (arg: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
  f7: (arg: G) => H,
  f8: (arg: H) => I,
  f9: (arg: I) => J,
  f10: (arg: J) => K,
  f11: (arg: K) => L,
): PipeReturn<
  [
    typeof f1,
    typeof f2,
    typeof f3,
    typeof f4,
    typeof f5,
    typeof f6,
    typeof f7,
    typeof f8,
    typeof f9,
    typeof f10,
    typeof f11,
  ],
  A
>
// 12 functions
export function pipe<A, B, C, D, E, F, G, H, I, J, K, L, M>(
  arg: A,
  f1: (arg: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
  f7: (arg: G) => H,
  f8: (arg: H) => I,
  f9: (arg: I) => J,
  f10: (arg: J) => K,
  f11: (arg: K) => L,
  f12: (arg: L) => M,
): PipeReturn<
  [
    typeof f1,
    typeof f2,
    typeof f3,
    typeof f4,
    typeof f5,
    typeof f6,
    typeof f7,
    typeof f8,
    typeof f9,
    typeof f10,
    typeof f11,
    typeof f12,
  ],
  A
>
// 13 functions
export function pipe<A, B, C, D, E, F, G, H, I, J, K, L, M, N>(
  arg: A,
  f1: (arg: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
  f7: (arg: G) => H,
  f8: (arg: H) => I,
  f9: (arg: I) => J,
  f10: (arg: J) => K,
  f11: (arg: K) => L,
  f12: (arg: L) => M,
  f13: (arg: M) => N,
): PipeReturn<
  [
    typeof f1,
    typeof f2,
    typeof f3,
    typeof f4,
    typeof f5,
    typeof f6,
    typeof f7,
    typeof f8,
    typeof f9,
    typeof f10,
    typeof f11,
    typeof f12,
    typeof f13,
  ],
  A
>
// 14 functions
export function pipe<A, B, C, D, E, F, G, H, I, J, K, L, M, N, O>(
  arg: A,
  f1: (arg: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
  f7: (arg: G) => H,
  f8: (arg: H) => I,
  f9: (arg: I) => J,
  f10: (arg: J) => K,
  f11: (arg: K) => L,
  f12: (arg: L) => M,
  f13: (arg: M) => N,
  f14: (arg: N) => O,
): PipeReturn<
  [
    typeof f1,
    typeof f2,
    typeof f3,
    typeof f4,
    typeof f5,
    typeof f6,
    typeof f7,
    typeof f8,
    typeof f9,
    typeof f10,
    typeof f11,
    typeof f12,
    typeof f13,
    typeof f14,
  ],
  A
>
// 15 functions
export function pipe<A, B, C, D, E, F, G, H, I, J, K, L, M, N, O, P>(
  arg: A,
  f1: (arg: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
  f7: (arg: G) => H,
  f8: (arg: H) => I,
  f9: (arg: I) => J,
  f10: (arg: J) => K,
  f11: (arg: K) => L,
  f12: (arg: L) => M,
  f13: (arg: M) => N,
  f14: (arg: N) => O,
  f15: (arg: O) => P,
): PipeReturn<
  [
    typeof f1,
    typeof f2,
    typeof f3,
    typeof f4,
    typeof f5,
    typeof f6,
    typeof f7,
    typeof f8,
    typeof f9,
    typeof f10,
    typeof f11,
    typeof f12,
    typeof f13,
    typeof f14,
    typeof f15,
  ],
  A
>
// Implementation signature (fallback for 16+ functions)
// oxlint-disable-next-line no-explicit-any
export function pipe<A, Fns extends [(arg: A) => any, ...λ[]]>(arg: A, ...fns: Fns): PipeReturn<Fns, A> {
  // @ts-expect-error - we want to use the any type here
  // oxlint-disable-next-line no-explicit-any, no-unsafe-return, no-unsafe-call, no-unsafe-type-assertion -- Required for pipe implementation
  return (flow(...(fns as [λ, ...λ[]])) as any)(arg)
}
