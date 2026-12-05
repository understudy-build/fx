import { FxTypeId } from "../fx/fx.types.ts"
import { pipeable } from "../shared/pipeable.ts"
import type { Result } from "./result.types.ts"

/**
 * Create a successful Result.
 *
 * @param value - The success value
 * @returns A Result with _tag: "Ok"
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const value = Result.ok(42)
 * // => { _tag: "Ok", value: 42 }
 * ```
 */
export const ok = <T>(value: T): Result<T, never> => {
  const result: Result<T, never> = {
    _tag: "Ok",
    value,
    pipe: pipeable,
    [FxTypeId]: {},
    // oxlint-disable-next-line require-yield
    *[Symbol.iterator](): Generator<Result<never, never>, T, unknown> {
      return value
    },
  }
  return result
}

/**
 * Create an error Result.
 *
 * @param error - The error value
 * @returns A Result with _tag: "Err"
 *
 * @example
 * ```ts
 * import { Result } from "@understudy-build/fx"
 *
 * const value = Result.err("boom")
 * // => { _tag: "Err", error: "boom" }
 * ```
 */
export const err = <E>(error: E): Result<never, E> => {
  const result: Result<never, E> = {
    _tag: "Err",
    error,
    pipe: pipeable,
    [FxTypeId]: {},
    *[Symbol.iterator](): Generator<Result<never, E>, never, unknown> {
      yield result
      throw new Error("Unreachable: Fx.gen should short-circuit on error")
    },
  }
  return result
}
