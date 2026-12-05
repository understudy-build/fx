/**
 * Ordering result of comparing two values.
 *
 * - `-1`: first value is less than second
 * - `0`: values are equal
 * - `1`: first value is greater than second
 */
export type Ordering = -1 | 0 | 1

/**
 * Total ordering function for values of type `A`.
 *
 * An order must be consistent and return one of `-1 | 0 | 1`.
 */
export type Order<in A> = (self: A, that: A) => Ordering

/**
 * Inclusive bounds used by `clamp` and `between`.
 */
export type OrderBounds<A> = {
  readonly minimum: A
  readonly maximum: A
}
