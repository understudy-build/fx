/**
 * Ordering combinators and instances for deterministic sorting and comparisons.
 *
 * **Mental model**
 * - `Order<A>` compares two values and returns `-1 | 0 | 1`.
 * - Compose reusable comparators with `by`, `merge`, and `reverse`.
 *
 * **Common tasks**
 * - Use built-ins like `Order.number`, `Order.string`, `Order.date`.
 * - Build custom orders with `Order.make`, `Order.by`, `Order.struct`.
 * - Sort with `Order.sort`, `Order.sortWith`, `Order.sortBy`.
 *
 * **Gotchas**
 * - Orders should be total and stable for predictable sorting.
 * - `Order.merge` uses lexicographic tie-breaking.
 *
 * **Quickstart**
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const byAge = Order.by(Order.number, (user: { age: number }) => user.age)
 * const sorted = Order.sort([{ age: 2 }, { age: 1 }], byAge)
 * ```
 *
 * @module
 */
import { dual } from "../shared/dual.ts"
import type { Order as OrderType, OrderBounds, Ordering as OrderingType } from "./order.types.ts"

/**
 * Re-exported `Order` type.
 *
 * @example
 * ```ts
 * import type { Order } from "@understudy-build/fx"
 *
 * type Example = Order.Order<unknown>
 * ```
 */
export type Order<A> = OrderType<A>

/**
 * Re-exported `Ordering` type.
 *
 * @example
 * ```ts
 * import type { Order } from "@understudy-build/fx"
 *
 * type Example = Order.Ordering
 * ```
 */
export type Ordering = OrderingType

/**
 * Create an `Order` from a comparison function.
 *
 * The created order short-circuits identical references (`===`) to `0`.
 *
 * @param compare - Comparison function returning `-1 | 0 | 1`
 * @returns An order function
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const byLength = Order.make<string>((self, that) =>
 *   self.length < that.length ? -1 : self.length > that.length ? 1 : 0,
 * )
 * const result = byLength("a", "bbb")
 * // => -1
 * ```
 */
export function make<A>(compare: (self: A, that: A) => Ordering): OrderType<A> {
  return (self, that) => (self === that ? 0 : compare(self, that))
}

/**
 * `Order` instance for strings (lexicographic, case-sensitive).
 *
 * Use `Order.locale` for locale-aware human-facing ordering.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const result = Order.string("a", "b")
 * // => -1
 * ```
 */
export const string: OrderType<string> = make((self, that) => (self < that ? -1 : 1))

const defaultLocaleOptions: Intl.CollatorOptions = { numeric: true }

/**
 * Create a locale-aware `Order`.
 *
 * This is intended for human-facing sorting where locale rules matter.
 * The collator is created once when `Order.locale` is called, so reuse the
 * returned order when sorting repeatedly.
 *
 * @param locales - Locale tags passed to `Intl.Collator`
 * @param options - Collator options passed to `Intl.Collator`
 * @returns A string order normalized to `-1 | 0 | 1`
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const result = Order.locale("en", { numeric: true })("2", "10")
 * // => -1
 * ```
 */
export function locale(
  locales: Intl.LocalesArgument = "en",
  options: Intl.CollatorOptions = defaultLocaleOptions,
): OrderType<string> {
  const collator = new Intl.Collator(locales, options)
  return make((self, that) => {
    const result = collator.compare(self, that)
    return result < 0 ? -1 : result > 0 ? 1 : 0
  })
}

/**
 * `Order` instance for numbers.
 *
 * - `NaN` equals `NaN`
 * - `NaN` is less than any non-`NaN`
 * - `0` equals `-0`
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const result = Order.number(1, 2)
 * // => -1
 * ```
 */
export const number: OrderType<number> = make((self, that) => {
  if (Number.isNaN(self) && Number.isNaN(that)) return 0
  if (Number.isNaN(self)) return -1
  if (Number.isNaN(that)) return 1
  return self < that ? -1 : 1
})

/**
 * `Order` instance for booleans where `false < true`.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const result = Order.boolean(false, true)
 * // => -1
 * ```
 */
export const boolean: OrderType<boolean> = make((self, that) => (self < that ? -1 : 1))

/**
 * `Order` instance for bigints.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const result = Order.bigint(1n, 2n)
 * // => -1
 * ```
 */
export const bigint: OrderType<bigint> = make((self, that) => (self < that ? -1 : 1))

/**
 * `Order` instance for dates based on `getTime()`.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const result = Order.date(new Date("2024-01-01"), new Date("2024-01-02"))
 * // => -1
 * ```
 */
export const date: OrderType<Date> = make((self, that) => number(self.getTime(), that.getTime()))

/**
 * Create an order that treats all values as equal.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const compare = Order.alwaysEqual<number>()
 * const result = compare(1, 2)
 * // => 0
 * ```
 */
export function alwaysEqual<A>(): OrderType<A> {
  return make(() => 0)
}

/**
 * Reverse an existing order.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const desc = Order.reverse(Order.number)
 * const result = desc(1, 2)
 * // => 1
 * ```
 */
export function reverse<A>(order: OrderType<A>): OrderType<A> {
  return make((self, that) => order(that, self))
}

/**
 * Map inputs before comparison.
 *
 * Supports data-first and data-last styles:
 * - `by(order, project)`
 * - `pipe(order, by(project))`
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * type User = { age: number }
 * const dataFirst = Order.by(Order.number, (user: User) => user.age)
 * const compareFirst = dataFirst({ age: 1 }, { age: 2 })
 * // => -1
 *
 * const dataLast = Order.by((user: User) => user.age)(Order.number)
 * const compareLast = dataLast({ age: 1 }, { age: 2 })
 * // => -1
 * ```
 */
export const by: {
  <B, A>(project: (value: B) => A): (order: OrderType<A>) => OrderType<B>
  <A, B>(order: OrderType<A>, project: (value: B) => A): OrderType<B>
} = dual(2, <A, B>(order: OrderType<A>, project: (value: B) => A): OrderType<B> =>
  make((self, that) => order(project(self), project(that))),
)

const mergeBinary = <A>(self: OrderType<A>, that: OrderType<A>): OrderType<A> =>
  make((a, b) => {
    const result = self(a, b)
    if (result !== 0) return result
    return that(a, b)
  })

const mergeAll = <A>(orders: Iterable<OrderType<A>>): OrderType<A> => {
  const all = Array.from(orders)
  if (all.length === 0) return alwaysEqual()
  if (all.length === 1) return all[0]!

  return make((a, b) => {
    for (const order of all) {
      const result = order(a, b)
      if (result !== 0) return result
    }
    return 0
  })
}

function mergeOverload<A>(that: OrderType<A>): (self: OrderType<A>) => OrderType<A>
function mergeOverload<A>(self: OrderType<A>, that: OrderType<A>): OrderType<A>
function mergeOverload<A>(orders: Iterable<OrderType<A>>): OrderType<A>
function mergeOverload<A>(
  selfOrThatOrOrders: OrderType<A> | Iterable<OrderType<A>>,
  that?: OrderType<A>,
): ((self: OrderType<A>) => OrderType<A>) | OrderType<A> {
  if (that !== undefined) {
    if (typeof selfOrThatOrOrders !== "function") {
      throw new TypeError("Order.merge(self, that) requires two order functions")
    }
    return mergeBinary(selfOrThatOrOrders, that)
  }

  if (typeof selfOrThatOrOrders === "function") {
    return (self: OrderType<A>) => mergeBinary(self, selfOrThatOrOrders)
  }

  return mergeAll(selfOrThatOrOrders)
}

/**
 * Merge orders lexicographically.
 *
 * Supports three forms:
 * - `merge(self, that)`
 * - `merge(that)(self)`
 * - `merge([order1, order2, ...])`
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * type User = { first: string; last: string }
 * const byLast = Order.by(Order.string, (user: User) => user.last)
 * const byFirst = Order.by(Order.string, (user: User) => user.first)
 * const compare = Order.merge([byLast, byFirst])({ first: "Ada", last: "Lovelace" }, { first: "Alan", last: "Turing" })
 * // => -1
 * ```
 */
export const merge: {
  <A>(that: OrderType<A>): (self: OrderType<A>) => OrderType<A>
  <A>(self: OrderType<A>, that: OrderType<A>): OrderType<A>
  <A>(orders: Iterable<OrderType<A>>): OrderType<A>
} = mergeOverload

/**
 * Create an order for tuples, compared left-to-right.
 */
type TupleOrders<Elements extends ReadonlyArray<unknown>> = {
  readonly [K in keyof Elements]: OrderType<Elements[K]>
}

/**
 * tuple utility.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const compare = Order.tuple([Order.string, Order.number] as const)(["a", 1], ["a", 2])
 * // => -1
 * ```
 */
export function tuple<const Elements extends ReadonlyArray<unknown>>(
  orders: TupleOrders<Elements>,
): OrderType<Elements> {
  return make((self, that) => {
    for (let i = 0; i < orders.length; i++) {
      const order = orders[i]!
      const result = order(self[i], that[i])
      if (result !== 0) return result
    }
    return 0
  })
}

/**
 * Create an order for arrays.
 *
 * Arrays are compared element-by-element, then by length when all compared
 * elements are equal.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const compare = Order.array(Order.number)([1, 2], [1, 3])
 * // => -1
 * ```
 */
export function array<A>(order: OrderType<A>): OrderType<readonly A[]> {
  return make((self, that) => {
    const minLength = Math.min(self.length, that.length)
    for (let i = 0; i < minLength; i++) {
      const result = order(self[i]!, that[i]!)
      if (result !== 0) return result
    }
    return number(self.length, that.length)
  })
}

/**
 * Create an order for objects by key order in `fields`.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const compare = Order.struct<{ id: number; name: string }>({
 *   id: Order.number,
 *   name: Order.string,
 * })({ id: 1, name: "a" }, { id: 1, name: "b" })
 * // => -1
 * ```
 */
export function struct<const R extends Record<string, unknown>>(fields: {
  readonly [K in keyof R]: OrderType<R[K]>
}): OrderType<R> {
  const keys = Object.keys(fields) as Array<keyof R>

  return make((self, that) => {
    for (const key of keys) {
      const result = fields[key](self[key], that[key])
      if (result !== 0) return result
    }
    return 0
  })
}

/**
 * Test strict less-than using an order.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const result = Order.lessThan(Order.number)(1, 2)
 * // => true
 * ```
 */
export const lessThan = <A>(
  order: OrderType<A>,
): {
  (that: A): (self: A) => boolean
  (self: A, that: A): boolean
} => dual(2, (self: A, that: A) => order(self, that) === -1)

/**
 * Test less-than-or-equal using an order.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const result = Order.lessThanOrEqual(Order.number)(2, 2)
 * // => true
 * ```
 */
export const lessThanOrEqual = <A>(
  order: OrderType<A>,
): {
  (that: A): (self: A) => boolean
  (self: A, that: A): boolean
} => dual(2, (self: A, that: A) => order(self, that) !== 1)

/**
 * Test strict greater-than using an order.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const result = Order.greaterThan(Order.number)(3, 2)
 * // => true
 * ```
 */
export const greaterThan = <A>(
  order: OrderType<A>,
): {
  (that: A): (self: A) => boolean
  (self: A, that: A): boolean
} => dual(2, (self: A, that: A) => order(self, that) === 1)

/**
 * Test greater-than-or-equal using an order.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const result = Order.greaterThanOrEqual(Order.number)(2, 2)
 * // => true
 * ```
 */
export const greaterThanOrEqual = <A>(
  order: OrderType<A>,
): {
  (that: A): (self: A) => boolean
  (self: A, that: A): boolean
} => dual(2, (self: A, that: A) => order(self, that) !== -1)

/**
 * Get the minimum of two values.
 *
 * If equal, returns the first argument.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const value = Order.min(Order.number)(3, 5)
 * // => 3
 * ```
 */
export const min = <A>(
  order: OrderType<A>,
): {
  (that: A): (self: A) => A
  (self: A, that: A): A
} => dual(2, (self: A, that: A) => (self === that || order(self, that) < 1 ? self : that))

/**
 * Get the maximum of two values.
 *
 * If equal, returns the first argument.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const value = Order.max(Order.number)(3, 5)
 * // => 5
 * ```
 */
export const max = <A>(
  order: OrderType<A>,
): {
  (that: A): (self: A) => A
  (self: A, that: A): A
} => dual(2, (self: A, that: A) => (self === that || order(self, that) > -1 ? self : that))

/**
 * Clamp a value to inclusive bounds.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const value = Order.clamp(Order.number)(7, { minimum: 0, maximum: 5 })
 * // => 5
 * ```
 */
export const clamp = <A>(
  order: OrderType<A>,
): {
  (bounds: OrderBounds<A>): (self: A) => A
  (self: A, bounds: OrderBounds<A>): A
} => dual(2, (self: A, bounds: OrderBounds<A>): A => min(order)(bounds.maximum, max(order)(bounds.minimum, self)))

/**
 * Check whether a value is within inclusive bounds.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const isBetween = Order.between(Order.number)(3, { minimum: 0, maximum: 5 })
 * // => true
 * ```
 */
export const between = <A>(
  order: OrderType<A>,
): {
  (bounds: OrderBounds<A>): (self: A) => boolean
  (self: A, bounds: OrderBounds<A>): boolean
} =>
  dual(
    2,
    (self: A, bounds: OrderBounds<A>): boolean =>
      !lessThan(order)(self, bounds.minimum) && !greaterThan(order)(self, bounds.maximum),
  )

/**
 * Sort an iterable by an order, returning a new array.
 *
 * Supports data-first and data-last styles.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const values = [3, 1, 2]
 * const dataFirst = Order.sort(values, Order.number)
 * // => [1, 2, 3]
 *
 * const dataLast = Order.sort(Order.number)(values)
 * // => [1, 2, 3]
 * ```
 */
export const sort: {
  <B>(order: OrderType<B>): <A extends B>(input: Iterable<A>) => A[]
  <A extends B, B>(input: Iterable<A>, order: OrderType<B>): A[]
} = dual(2, <A extends B, B>(input: Iterable<A>, order: OrderType<B>): A[] => {
  const output = Array.from(input)
  output.sort((self, that) => order(self, that))
  return output
})

/**
 * Sort an iterable by a projected value.
 *
 * Supports data-first and data-last styles.
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const users = [{ age: 2 }, { age: 1 }]
 * const dataFirst = Order.sortWith(users, (user) => user.age, Order.number)
 * // => [{ age: 1 }, { age: 2 }]
 *
 * const dataLast = Order.sortWith((user: { age: number }) => user.age, Order.number)(users)
 * // => [{ age: 1 }, { age: 2 }]
 * ```
 */
export const sortWith: {
  <A, B>(project: (value: A) => B, order: OrderType<B>): (input: Iterable<A>) => A[]
  <A, B>(input: Iterable<A>, project: (value: A) => B, order: OrderType<B>): A[]
} = dual(3, <A, B>(input: Iterable<A>, project: (value: A) => B, order: OrderType<B>): A[] => {
  const output = Array.from(input, (value) => [value, project(value)] as const)
  output.sort(([, a], [, b]) => order(a, b))
  return output.map(([value]) => value)
})

/**
 * Sort an iterable by multiple orders, in sequence.
 *
 * - first order has highest priority
 * - ties are broken by subsequent orders
 * - no orders returns a shallow copy preserving iteration order
 *
 * @example
 * ```ts
 * import { Order } from "@understudy-build/fx"
 *
 * const users = [{ age: 2, name: "b" }, { age: 1, name: "a" }]
 * const sorted = Order.sortBy(Order.by(Order.number, (user: { age: number; name: string }) => user.age))(users)
 * // => [{ age: 1, name: "a" }, { age: 2, name: "b" }]
 * ```
 */
export const sortBy = <A>(...orders: readonly OrderType<A>[]) => {
  if (orders.length === 0) {
    return (input: Iterable<A>): A[] => Array.from(input)
  }

  const merged = merge(orders)
  return (input: Iterable<A>): A[] => sort(input, merged)
}
