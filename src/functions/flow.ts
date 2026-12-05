/**
 * Point-free function composition utilities.
 *
 * **Mental model**
 * - `flow(fn1, fn2...)` returns a new composed function.
 * - Each function receives the previous function output exactly as returned.
 *
 * **Common tasks**
 * - Build reusable transformation functions.
 * - Compose synchronous transformations.
 *
 * **Gotchas**
 * - The first function controls the input parameter list.
 * - Promise values are ordinary values; use `Fx` or explicit `.then` composition when suspension is required.
 * - For immediate execution on a value, use `pipe`.
 *
 * **Quickstart**
 *
 * @example
 * ```ts
 * import { flow } from "@understudy-build/fx"
 *
 * const toLabel = flow((n: number) => n + 1, (n) => `value:${n}`)
 * ```
 *
 * @module
 */
import type { λ } from "../shared/lambda.types.ts"
import type { FlowdFun } from "./flow.types.ts"

/**
 * Given a list of functions returns a function that will execute the given
 * functions one after another, always passing the result of the previous
 * function as an argument to the next function.
 *
 * Type inference: This function provides automatic type inference for chains of
 * 1-15 functions. Each function's parameter type is automatically inferred from
 * the previous function's return type. For chains longer than 15 functions,
 * types must be explicitly specified.
 *
 * Promise values are not awaited. A following function must explicitly accept
 * the Promise returned by the previous function.
 *
 * @see {@link pipe} for immediate execution with an initial value
 *
 * @example
 * ```ts
 * import { flow } from "@understudy-build/fx"
 *
 * const toLabel = flow((n: number) => n + 1, (n) => `value:${n}`)
 * const result = toLabel(2)
 * // => "value:3"
 * ```
 */
// 1 function
export function flow<A extends unknown[], B>(f1: (...args: A) => B): FlowdFun<[typeof f1]>
// 2 functions
export function flow<A extends unknown[], B, C>(
  f1: (...args: A) => B,
  f2: (arg: B) => C,
): FlowdFun<[typeof f1, typeof f2]>
// 3 functions
export function flow<A extends unknown[], B, C, D>(
  f1: (...args: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
): FlowdFun<[typeof f1, typeof f2, typeof f3]>
// 4 functions
export function flow<A extends unknown[], B, C, D, E>(
  f1: (...args: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
): FlowdFun<[typeof f1, typeof f2, typeof f3, typeof f4]>
// 5 functions
export function flow<A extends unknown[], B, C, D, E, F>(
  f1: (...args: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
): FlowdFun<[typeof f1, typeof f2, typeof f3, typeof f4, typeof f5]>
// 6 functions
export function flow<A extends unknown[], B, C, D, E, F, G>(
  f1: (...args: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
): FlowdFun<[typeof f1, typeof f2, typeof f3, typeof f4, typeof f5, typeof f6]>
// 7 functions
export function flow<A extends unknown[], B, C, D, E, F, G, H>(
  f1: (...args: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
  f7: (arg: G) => H,
): FlowdFun<[typeof f1, typeof f2, typeof f3, typeof f4, typeof f5, typeof f6, typeof f7]>
// 8 functions
export function flow<A extends unknown[], B, C, D, E, F, G, H, I>(
  f1: (...args: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
  f7: (arg: G) => H,
  f8: (arg: H) => I,
): FlowdFun<[typeof f1, typeof f2, typeof f3, typeof f4, typeof f5, typeof f6, typeof f7, typeof f8]>
// 9 functions
export function flow<A extends unknown[], B, C, D, E, F, G, H, I, J>(
  f1: (...args: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
  f7: (arg: G) => H,
  f8: (arg: H) => I,
  f9: (arg: I) => J,
): FlowdFun<[typeof f1, typeof f2, typeof f3, typeof f4, typeof f5, typeof f6, typeof f7, typeof f8, typeof f9]>
// 10 functions
export function flow<A extends unknown[], B, C, D, E, F, G, H, I, J, K>(
  f1: (...args: A) => B,
  f2: (arg: B) => C,
  f3: (arg: C) => D,
  f4: (arg: D) => E,
  f5: (arg: E) => F,
  f6: (arg: F) => G,
  f7: (arg: G) => H,
  f8: (arg: H) => I,
  f9: (arg: I) => J,
  f10: (arg: J) => K,
): FlowdFun<
  [typeof f1, typeof f2, typeof f3, typeof f4, typeof f5, typeof f6, typeof f7, typeof f8, typeof f9, typeof f10]
>
// 11 functions
export function flow<A extends unknown[], B, C, D, E, F, G, H, I, J, K, L>(
  f1: (...args: A) => B,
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
): FlowdFun<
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
  ]
>
// 12 functions
export function flow<A extends unknown[], B, C, D, E, F, G, H, I, J, K, L, M>(
  f1: (...args: A) => B,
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
): FlowdFun<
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
  ]
>
// 13 functions
export function flow<A extends unknown[], B, C, D, E, F, G, H, I, J, K, L, M, N>(
  f1: (...args: A) => B,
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
): FlowdFun<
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
  ]
>
// 14 functions
export function flow<A extends unknown[], B, C, D, E, F, G, H, I, J, K, L, M, N, O>(
  f1: (...args: A) => B,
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
): FlowdFun<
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
  ]
>
// 15 functions
export function flow<A extends unknown[], B, C, D, E, F, G, H, I, J, K, L, M, N, O, P>(
  f1: (...args: A) => B,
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
): FlowdFun<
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
  ]
>
// Implementation signature (fallback for 16+ functions)
export function flow<Fns extends [λ, ...λ[]]>(...fns: Fns): FlowdFun<Fns> {
  // oxlint-disable-next-line
  return ((...args) => {
    // oxlint-disable-next-line
    let nextArgs: unknown[] = args

    for (let i = 0; i < fns.length; i++) {
      // oxlint-disable-next-line
      nextArgs = [fns[i]?.(...nextArgs)]
    }

    return nextArgs[0]
  }) as FlowdFun<Fns>
}
