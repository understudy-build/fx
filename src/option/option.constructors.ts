import { FxTypeId } from "../fx/fx.types.ts"
import { pipeable } from "../shared/pipeable.ts"
import { NoSuchElementError } from "./option.types.ts"
import type { Option } from "./option.types.ts"

/**
 * Create an Option with a value.
 *
 * @param value - The value to wrap
 * @returns An Option with `_tag: "Some"`
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const value = Option.some(42)
 * // => { _tag: "Some", value: 42 }
 * ```
 */
export const some = <T>(value: T): Option<T> => ({
  _tag: "Some",
  value,
  [FxTypeId]: {},
  pipe: pipeable,
  // oxlint-disable-next-line require-yield
  *[Symbol.iterator](): Generator<NoSuchElementError, T, unknown> {
    return value
  },
})

/**
 * Create an Option with no value.
 *
 * @returns An Option with `_tag: "None"`
 *
 * @example
 * ```ts
 * import { Option } from "@understudy-build/fx"
 *
 * const value = Option.none<number>()
 * // => { _tag: "None" }
 * ```
 */
export const none = <T = never>(): Option<T> => ({
  _tag: "None",
  [FxTypeId]: {},
  pipe: pipeable,
  *[Symbol.iterator](): Generator<NoSuchElementError, never, unknown> {
    yield new NoSuchElementError()
    throw new Error("Unreachable: Fx.gen should short-circuit on NoSuchElementError")
  },
})
