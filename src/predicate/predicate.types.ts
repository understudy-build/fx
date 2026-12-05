/**
 * A predicate function that tests a value and returns a boolean.
 *
 * @template T - The type of value being tested
 */
export type Predicate<in T> = (value: T) => boolean

/**
 * A refinement predicate that narrows type T to subtype U.
 * This is a type guard - when it returns true, TypeScript knows
 * the value is of the narrower type U.
 *
 * @template T - The base type
 * @template U - The narrower type (must extend T)
 *
 * @example
 * ```ts
 * // Built-in refinement
 * const isString: Refinement<unknown, string> = (v): v is string =>
 *   typeof v === "string"
 *
 * // Usage with filter
 * const mixed: (string | number)[] = ["a", 1, "b", 2]
 * const strings: string[] = mixed.filter(isString)
 * ```
 */
export type Refinement<in T, out U extends T> = (value: T) => value is U
