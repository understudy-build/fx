import type { Discriminator } from "../shared/discriminator.types.ts"

export type StructuralPrimitive = null | undefined | boolean | string | number | bigint
export type StructuralValue =
  | StructuralPrimitive
  | readonly StructuralValue[]
  | { readonly [key: string]: StructuralValue }
export type StructuralRecord = { readonly [key: string]: StructuralValue }
export type TaggedPayload = StructuralRecord & { readonly _tag?: never }

// ============================================================================
// Tagged Types
// ============================================================================

/**
 * A tagged value object created by tagged().
 * Contains the data fields plus a readonly _tag discriminator.
 */
export type TaggedValue<Tag extends string, T extends TaggedPayload> = Readonly<T> & Discriminator<Tag>

/**
 * A tagged value constructor created by tagged().
 * Can be called as a function to create values, and has static methods
 * for type checking, equality comparison, and hashing.
 */
export type TaggedConstructor<Tag extends string, T extends TaggedPayload> = {
  /** The _tag discriminator value */
  readonly _tag: Tag
  /** Create a new tagged value */
  (input: T): TaggedValue<Tag, T>
  /** Check only the discriminator of an unknown value. */
  isTag(value: unknown): value is Discriminator<Tag>
  /** Narrow an already-typed tagged union to this constructor's member. */
  is<Union extends Discriminator>(value: Union): value is Extract<Union, Discriminator<Tag>>
  /** Compare two tagged values for structural equality */
  equals(a: TaggedValue<Tag, T>, b: TaggedValue<Tag, T>): boolean
  /** Compute hash code for a tagged value */
  hash(value: TaggedValue<Tag, T>): number
}

// ============================================================================
// Struct Types
// ============================================================================

/**
 * A struct value object created by struct().
 * A frozen object with equals() and hash() methods (non-enumerable).
 */
export type StructValue<T extends Record<string, unknown>> = Readonly<T> & {
  /** Compare with another object for structural equality */
  equals(other: T): boolean
  /** Compute hash code */
  hash(): number
}

// ============================================================================
// Tuple Types
// ============================================================================

/**
 * A tuple value object created by tuple().
 * A frozen array-like with equals() and hash() methods.
 */
export type TupleValue<T extends readonly StructuralValue[]> = {
  readonly [K in keyof T]: T[K]
} & {
  readonly length: T["length"]
  /** Compare with another tuple for structural equality */
  equals(other: readonly unknown[]): boolean
  /** Compute hash code */
  hash(): number
  // Array iteration support
  [Symbol.iterator](): IterableIterator<T[number]>
}

// ============================================================================
// Array Types
// ============================================================================

/**
 * An array value object created by array().
 * A frozen array with equals(), hash(), and chainable map/filter methods.
 *
 * Note: Does not extend ReadonlyArray to allow custom map/filter return types.
 */
export type ArrayValue<out T extends StructuralValue> = {
  readonly [index: number]: T
  readonly length: number
  /** Compare with another array for structural equality */
  equals(other: ArrayValue<StructuralValue> | readonly StructuralValue[]): boolean
  /** Compute hash code */
  hash(): number
  /** Map over elements, returning a new ArrayValue */
  map<U extends StructuralValue>(fn: (item: T, index: number, array: readonly T[]) => U): ArrayValue<U>
  /** Filter elements, returning a new ArrayValue */
  filter(fn: (item: T, index: number, array: readonly T[]) => boolean): ArrayValue<T>
  // Array iteration support
  [Symbol.iterator](): IterableIterator<T>
  // Common array methods (read-only)
  forEach(fn: (item: T, index: number, array: readonly T[]) => void): void
  find(fn: (item: T, index: number, array: readonly T[]) => boolean): T | undefined
  findIndex(fn: (item: T, index: number, array: readonly T[]) => boolean): number
  some(fn: (item: T, index: number, array: readonly T[]) => boolean): boolean
  every(fn: (item: T, index: number, array: readonly T[]) => boolean): boolean
  includes(item: T): boolean
  indexOf(item: T): number
  reduce<U>(fn: (acc: U, item: T, index: number, array: readonly T[]) => U, initial: U): U
  slice(start?: number, end?: number): ArrayValue<T>
  concat(...items: readonly (T | readonly T[])[]): ArrayValue<T>
  join(separator?: string): string
}
