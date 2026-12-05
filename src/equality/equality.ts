import type { Discriminator } from "../shared/discriminator.types.ts"

// ============================================================================
// Hashing (FNV-1a inspired algorithm)
// ============================================================================

const FNV_OFFSET = 2166136261
const FNV_PRIME = 16777619
const CYCLE_MARKER = 0x6379636c
const ARRAY_MARKER = 0x5b5d
const RECORD_MARKER = 0x7b7d
const HOLE_MARKER = 0x686f6c65
const UNSUPPORTED_MARKER = 0x756e7375

type HashState = {
  readonly inProgress: WeakSet<object>
}

const createHashState = (): HashState => ({
  inProgress: new WeakSet<object>(),
})

const mix = (hash: number, value: number): number => {
  // oxlint-disable-next-line unicorn/prefer-math-trunc -- Hashes are normalized to unsigned 32-bit integers.
  return Math.imul(hash ^ value, FNV_PRIME) >>> 0
}

const hashString = (value: string): number => {
  let hash = FNV_OFFSET
  for (let index = 0; index < value.length; index++) {
    hash = mix(hash, value.codePointAt(index)!)
  }
  return hash
}

const isPlainRecord = (value: object): boolean => {
  const prototype = Object.getPrototypeOf(value)
  return prototype === null || prototype === Object.prototype
}

const deepHashInternal = (value: unknown, state: HashState): number => {
  if (value === null) return hashString("null")
  if (value === undefined) return hashString("undefined")

  /* oxlint-disable no-case-declarations, switch-exhaustiveness-check -- Each branch uses a distinct structural marker. */
  switch (typeof value) {
    case "boolean":
      return hashString(`boolean:${String(value)}`)
    case "number":
      return hashString(
        Number.isNaN(value) ? "number:NaN" : Object.is(value, -0) ? "number:-0" : `number:${String(value)}`,
      )
    case "string":
      return hashString(`string:${value}`)
    case "bigint":
      return hashString(`bigint:${String(value)}`)
    case "function":
    case "symbol":
      return mix(FNV_OFFSET, UNSUPPORTED_MARKER)
    case "object": {
      if (state.inProgress.has(value)) return mix(FNV_OFFSET, CYCLE_MARKER)
      state.inProgress.add(value)

      if (Array.isArray(value)) {
        let hash = mix(FNV_OFFSET, ARRAY_MARKER)
        hash = mix(hash, value.length)
        for (let index = 0; index < value.length; index++) {
          hash = Object.hasOwn(value, index) ? mix(hash, deepHashInternal(value[index], state)) : mix(hash, HOLE_MARKER)
        }
        state.inProgress.delete(value)
        return hash
      }

      if (!isPlainRecord(value)) {
        state.inProgress.delete(value)
        return mix(FNV_OFFSET, UNSUPPORTED_MARKER)
      }

      let hash = mix(FNV_OFFSET, RECORD_MARKER)
      const obj = value as Record<string, unknown>
      const keys = Object.keys(obj).toSorted()
      for (const key of keys) {
        const descriptor = Object.getOwnPropertyDescriptor(obj, key)
        hash = mix(hash, hashString(key))
        hash = mix(
          hash,
          descriptor !== undefined && "value" in descriptor
            ? deepHashInternal(descriptor.value, state)
            : UNSUPPORTED_MARKER,
        )
      }
      state.inProgress.delete(value)
      return hash
    }
    default:
      return mix(FNV_OFFSET, UNSUPPORTED_MARKER)
  }
  /* oxlint-enable no-case-declarations */
}

/**
 * Compute a 32-bit hash code for any value using an FNV-1a inspired algorithm.
 *
 * Handles the supported structural primitives, arrays, and plain records.
 * Object keys are sorted for deterministic hashing regardless of insertion order.
 *
 * @param value - The value to hash (any type)
 * @returns A 32-bit unsigned integer hash code
 *
 * @example
 * ```ts
 * deepHash({ a: 1, b: 2 }) // deterministic number
 * deepHash({ b: 2, a: 1 }) // same number (keys sorted)
 * deepHash([1, 2, 3]) === deepHash([1, 2, 3]) // true
 * ```
 */
export function deepHash(value: unknown): number {
  return deepHashInternal(value, createHashState())
}

type EqualsState = WeakMap<object, WeakSet<object>>

const markComparedPair = (state: EqualsState, a: object, b: object): boolean => {
  const compared = state.get(a)
  if (compared?.has(b) === true) return true
  if (compared === undefined) {
    state.set(a, new WeakSet<object>([b]))
    return false
  }
  compared.add(b)
  return false
}

const unmarkComparedPair = (state: EqualsState, a: object, b: object): void => {
  state.get(a)?.delete(b)
}

const deepEqualsInternal = (a: unknown, b: unknown, state: EqualsState): boolean => {
  if (Object.is(a, b)) return true

  // Different types
  if (typeof a !== typeof b) return false

  // Handle null
  if (a === null || b === null) return false

  // Primitives (already checked === above)
  if (typeof a !== "object") return false
  if (typeof b !== "object") return false

  const aObjRef = a
  const bObjRef = b

  if (markComparedPair(state, aObjRef, bObjRef)) return false

  try {
    // Array comparison
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) return false
      for (let index = 0; index < a.length; index++) {
        const aHasIndex = Object.hasOwn(a, index)
        if (aHasIndex !== Object.hasOwn(b, index)) return false
        if (aHasIndex && !deepEqualsInternal(a[index], b[index], state)) return false
      }
      return true
    }

    // Plain object comparison
    if (Array.isArray(a) !== Array.isArray(b)) return false
    if (!isPlainRecord(a) || !isPlainRecord(b)) return false

    // oxlint-disable-next-line no-unsafe-type-assertion -- Required for object comparison
    const aObj = a as Record<string, unknown>
    // oxlint-disable-next-line no-unsafe-type-assertion -- Required for object comparison
    const bObj = b as Record<string, unknown>

    const aKeys = Object.keys(aObj)
    const bKeys = Object.keys(bObj)

    if (aKeys.length !== bKeys.length) return false

    return aKeys.every((key) => {
      if (!Object.hasOwn(bObj, key)) return false
      const aDescriptor = Object.getOwnPropertyDescriptor(aObj, key)
      const bDescriptor = Object.getOwnPropertyDescriptor(bObj, key)
      return (
        aDescriptor !== undefined &&
        bDescriptor !== undefined &&
        "value" in aDescriptor &&
        "value" in bDescriptor &&
        deepEqualsInternal(aDescriptor.value, bDescriptor.value, state)
      )
    })
  } finally {
    unmarkComparedPair(state, aObjRef, bObjRef)
  }
}

// ============================================================================
// Equality
// ============================================================================

/**
 * Deep structural equality comparison for two values.
 *
 * Compares by value rather than reference. Handles:
 * - Primitives (`Object.is`)
 * - null and undefined
 * - Arrays (element-wise, same length required)
 * - Plain objects (key-value pairs, same keys required)
 *
 * @param a - First value to compare
 * @param b - Second value to compare
 * @returns true if values are structurally equal
 *
 * @example
 * ```ts
 * deepEquals({ x: 1 }, { x: 1 }) // true
 * deepEquals([1, 2], [1, 2]) // true
 * deepEquals({ a: 1 }, { a: 1, b: 2 }) // false (different keys)
 * ```
 */
export function deepEquals(a: unknown, b: unknown): boolean {
  return deepEqualsInternal(a, b, new WeakMap<object, WeakSet<object>>())
}

// ============================================================================
// Factory Functions
// ============================================================================

/**
 * Create an equals method for a specific record type.
 *
 * Returns a function that compares two values of the same record type.
 * Returns false if either value doesn't have the expected _tag.
 *
 * @template Tag - The discriminator string literal type
 * @template T - The record's data type (excluding _tag)
 * @param _tag - The expected _tag discriminator value
 * @returns A binary equality function for the record type
 *
 * @example
 * ```ts
 * const equalsPoint = createEqualsMethod<'Point', { x: number; y: number }>('Point')
 * equalsPoint(
 *   { _tag: 'Point', x: 1, y: 2 },
 *   { _tag: 'Point', x: 1, y: 2 }
 * ) // true
 * ```
 */
export function createEqualsMethod<Tag extends string, T>(
  _tag: Tag,
): (a: T & Discriminator<Tag>, b: T & Discriminator<Tag>) => boolean {
  return (a, b) => {
    if (a === b) return true
    if (a._tag !== _tag || b._tag !== _tag) return false
    return deepEquals(a, b)
  }
}

/**
 * Create a hash method for a specific record type.
 *
 * Returns a function that computes a hash code for values of the record type.
 * Returns 0 if the value doesn't have the expected _tag.
 *
 * @template Tag - The discriminator string literal type
 * @template T - The record's data type (excluding _tag)
 * @param _tag - The expected _tag discriminator value
 * @returns A unary hash function for the record type
 *
 * @example
 * ```ts
 * const hashPoint = createHashMethod<'Point', { x: number; y: number }>('Point')
 * hashPoint({ _tag: 'Point', x: 1, y: 2 }) // number
 * ```
 */
export function createHashMethod<Tag extends string, T>(_tag: Tag): (value: T & Discriminator<Tag>) => number {
  return (value) => {
    if (value._tag !== _tag) return 0
    return deepHash(value)
  }
}
