// ============================================================================
// Type Checks
// ============================================================================

/**
 * Check if T is exactly `never`
 */
export type IsNever<T> = [T] extends [never] ? true : false

/**
 * Check if T is `any`
 */
export type IsAny<T> = 0 extends 1 & T ? true : false

/**
 * Check if T is `unknown`
 */
export type IsUnknown<T> = unknown extends T ? (IsAny<T> extends true ? false : true) : false

/**
 * Check if two types are exactly equal
 */
export type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

// ============================================================================
// Type Transformations
// ============================================================================

/**
 * Convert a union to an intersection
 * UnionToIntersection<A | B> => A & B
 */
export type UnionToIntersection<U> = (U extends unknown ? (k: U) => void : never) extends (k: infer I) => void
  ? I
  : never

/** Reject callbacks whose return value requires asynchronous sequencing. */
export type SyncCallback<Fn extends (...args: never[]) => unknown> = Fn &
  (ReturnType<Fn> extends PromiseLike<unknown> ? never : unknown)

/**
 * Prettify a type for better IDE display
 * Utility type that forces TypeScript to expand an intersection type
 * into a more readable object type in hover/intellisense.
 */
// oxlint-disable-next-line ban-types
export type Prettify<T> = { [K in keyof T]: T[K] } & {}

// ============================================================================
// Object Utilities
// ============================================================================

/**
 * Make all properties deeply optional
 */
export type DeepPartial<T> = T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T

/**
 * Make all properties deeply required
 */
export type DeepRequired<T> = T extends object ? { [K in keyof T]-?: DeepRequired<T[K]> } : T

/**
 * Make all properties deeply readonly
 */
export type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T

/**
 * Get keys of T where the value is assignable to V
 */
export type KeysOfType<T, V> = {
  [K in keyof T]: T[K] extends V ? K : never
}[keyof T]

/**
 * Merge two objects, B overwrites A
 */
export type Merge<A, B> = Prettify<Omit<A, keyof B> & B>

// ============================================================================
// Tuple Utilities
// ============================================================================

/**
 * Get the first element of a tuple
 */
export type Head<T extends readonly unknown[]> = T extends readonly [infer H, ...unknown[]] ? H : never

/**
 * Get all but the first element of a tuple
 */
export type Tail<T extends readonly unknown[]> = T extends readonly [unknown, ...infer R] ? R : never

/**
 * Get the last element of a tuple
 */
export type Last<T extends readonly unknown[]> = T extends readonly [...unknown[], infer L] ? L : never

/**
 * Get all but the last element of a tuple
 */
export type Init<T extends readonly unknown[]> = T extends readonly [...infer I, unknown] ? I : never

/**
 * Get the length of a tuple
 */
export type Length<T extends readonly unknown[]> = T["length"]

// ============================================================================
// Operation Variant Types
// ============================================================================

/**
 * Represents a successful result with a value.
 */
export type Ok<T> = {
  readonly _tag: "Ok"
  readonly value: T
}

/**
 * Represents a failed result with an error.
 */
export type Err<E> = {
  readonly _tag: "Err"
  readonly error: E
}
