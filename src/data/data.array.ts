import { deepEquals, deepHash } from "../equality/equality.ts"
import { assertStructuralArray, ownStructuralValue } from "./data.structural-value.ts"
import type { ArrayValue, StructuralValue } from "./data.types.ts"

/**
 * Create an array with structural equality.
 *
 * The returned array is frozen (immutable) and has non-enumerable
 * equals() and hash() methods for structural comparison.
 *
 * The map() and filter() methods are overridden to return ArrayValue,
 * enabling method chaining with preserved equality semantics.
 *
 * @template T - The element type of the array
 * @param items - The array elements
 * @returns A frozen array with equals(), hash(), map(), and filter()
 *
 * @see {@link tuple} for fixed-length typed tuples
 * @see {@link struct} for struct value types
 *
 * @example
 * ```ts
 * const arr1 = array([1, 2, 3])
 * const arr2 = array([1, 2, 3])
 *
 * arr1.equals(arr2) // true
 * arr1.hash() // number
 *
 * // Chainable operations return ArrayValue
 * arr1.map(x => x * 2) // ArrayValue<number>
 * arr1.filter(x => x > 1) // ArrayValue<number>
 *
 * // Chained equality check
 * arr1.map(x => x * 2).equals(array([2, 4, 6])) // true
 *
 * // Array is frozen
 * arr1[0] = 5 // TypeError
 * arr1.push(4) // TypeError
 * ```
 */
export function array<T extends StructuralValue>(items: readonly T[]): ArrayValue<T> {
  assertStructuralArray(items, "Data.array()")
  const value = ownStructuralValue(items, false)

  // Add equals method (non-enumerable)
  Object.defineProperty(value, "equals", {
    value: (other: readonly T[]) => deepEquals(value, other),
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

  // Override map to return ArrayValue
  const originalMap = value.map.bind(value)
  Object.defineProperty(value, "map", {
    value: <U extends StructuralValue>(fn: (item: T, index: number, arr: readonly T[]) => U): ArrayValue<U> => {
      return array(originalMap(fn))
    },
    enumerable: false,
    writable: false,
    configurable: false,
  })

  // Override filter to return ArrayValue
  const originalFilter = value.filter.bind(value)
  Object.defineProperty(value, "filter", {
    value: (fn: (item: T, index: number, arr: readonly T[]) => boolean): ArrayValue<T> => {
      return array(originalFilter(fn))
    },
    enumerable: false,
    writable: false,
    configurable: false,
  })

  // Override slice to return ArrayValue
  const originalSlice = value.slice.bind(value)
  Object.defineProperty(value, "slice", {
    value: (start?: number, end?: number): ArrayValue<T> => {
      return array(originalSlice(start, end))
    },
    enumerable: false,
    writable: false,
    configurable: false,
  })

  // Override concat to return ArrayValue
  const originalConcat = value.concat.bind(value)
  Object.defineProperty(value, "concat", {
    value: (...args: readonly (T | readonly T[])[]): ArrayValue<T> => {
      // oxlint-disable-next-line no-unsafe-type-assertion -- Required for concat argument spread
      return array(originalConcat(...(args as T[][])))
    },
    enumerable: false,
    writable: false,
    configurable: false,
  })

  // oxlint-disable-next-line no-unsafe-type-assertion -- Required for generic array return type
  return Object.freeze(value) as unknown as ArrayValue<T>
}
