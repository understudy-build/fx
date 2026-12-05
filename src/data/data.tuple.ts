import { deepEquals, deepHash } from "../equality/equality.ts"
import { ownStructuralValue } from "./data.structural-value.ts"
import type { StructuralValue, TupleValue } from "./data.types.ts"

/**
 * Create a tuple with structural equality.
 *
 * The returned tuple is frozen (immutable) and has non-enumerable
 * equals() and hash() methods for structural comparison.
 *
 * @template T - The tuple type as a readonly array of element types
 * @param args - The tuple elements
 * @returns A frozen tuple-like array with equals() and hash() methods
 *
 * @see {@link array} for variable-length arrays with equality
 * @see {@link struct} for struct value types
 *
 * @example
 * ```ts
 * const t1 = tuple(1, "hello", true)
 * const t2 = tuple(1, "hello", true)
 *
 * t1.equals(t2) // true
 * t1.hash() // number
 *
 * // Access elements (typed)
 * t1[0] // number
 * t1[1] // string
 * t1[2] // boolean
 *
 * // Tuple is frozen
 * t1[0] = 5 // TypeError
 * ```
 */
export function tuple<const T extends readonly StructuralValue[]>(...args: T): TupleValue<T> {
  const value = ownStructuralValue(args, false)

  // Add equals method (non-enumerable)
  Object.defineProperty(value, "equals", {
    value: (other: readonly unknown[]) => deepEquals(value, other),
    enumerable: false,
    writable: false,
    configurable: false,
  })

  // Add hash method (non-enumerable)
  Object.defineProperty(value, "hash", {
    value: () => deepHash(value),
    enumerable: false,
    writable: false,
    configurable: false,
  })

  // oxlint-disable-next-line no-unsafe-type-assertion -- Required for generic tuple return type
  return Object.freeze(value) as unknown as TupleValue<T>
}
