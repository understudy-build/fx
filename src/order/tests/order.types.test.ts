import { describe, expectTypeOf, it } from "vitest"

import { pipe } from "../../functions/pipe.ts"
import { Order } from "../index.ts"
import type { Order as OrderType, Ordering } from "../order.types.ts"

describe("Order type inference", () => {
  it("should expose Ordering and Order core types", () => {
    type Compare = OrderType<number>
    expectTypeOf<Ordering>().toEqualTypeOf<-1 | 0 | 1>()
    expectTypeOf<Compare>().toEqualTypeOf<(self: number, that: number) => Ordering>()
  })

  it("merge should infer in data-first form", () => {
    type User = { readonly name: string; readonly age: number }
    const byAge = Order.by(Order.number, (user: User) => user.age)
    const byName = Order.by(Order.string, (user: User) => user.name)

    const merged = Order.merge(byAge, byName)
    expectTypeOf(merged).toEqualTypeOf<OrderType<User>>()
  })

  it("merge should infer in data-last form", () => {
    type User = { readonly name: string; readonly age: number }
    const byAge = Order.by(Order.number, (user: User) => user.age)
    const byName = Order.by(Order.string, (user: User) => user.name)

    const merged = pipe(byAge, Order.merge(byName))
    expectTypeOf(merged).toEqualTypeOf<OrderType<User>>()
  })

  it("merge should infer in iterable form", () => {
    type User = { readonly name: string; readonly age: number }
    const byAge = Order.by(Order.number, (user: User) => user.age)
    const byName = Order.by(Order.string, (user: User) => user.name)

    const merged = Order.merge([byAge, byName])
    expectTypeOf(merged).toEqualTypeOf<OrderType<User>>()
  })

  it("locale should infer string order and compose with helpers", () => {
    type User = { readonly name: string; readonly age: number }
    const byName = Order.by(Order.locale("en"), (user: User) => user.name)
    const merged = Order.merge(
      byName,
      Order.by(Order.number, (user: User) => user.age),
    )
    const sortUsers = Order.sortBy(
      byName,
      Order.by(Order.number, (user: User) => user.age),
    )

    expectTypeOf(Order.locale("en", { numeric: true })).toEqualTypeOf<OrderType<string>>()
    expectTypeOf(byName).toEqualTypeOf<OrderType<User>>()
    expectTypeOf(merged).toEqualTypeOf<OrderType<User>>()
    expectTypeOf(sortUsers).toEqualTypeOf<(input: Iterable<User>) => User[]>()
  })

  it("tuple should infer positional element types", () => {
    const tupleOrder = Order.tuple([Order.string, Order.number])
    expectTypeOf(tupleOrder).toEqualTypeOf<OrderType<readonly [string, number]>>()
  })

  it("struct should infer field types", () => {
    const structOrder = Order.struct({
      name: Order.string,
      age: Order.number,
    })

    expectTypeOf(structOrder).toEqualTypeOf<OrderType<{ name: string; age: number }>>()
  })

  it("sort should infer output element type", () => {
    const numbers = Order.sort([3, 2, 1], Order.number)
    expectTypeOf(numbers).toEqualTypeOf<number[]>()
  })

  it("sortWith should infer output element type", () => {
    const users = Order.sortWith(
      [
        { name: "a", age: 2 },
        { name: "b", age: 1 },
      ],
      (user) => user.age,
      Order.number,
    )

    expectTypeOf(users).toEqualTypeOf<Array<{ name: string; age: number }>>()
  })

  it("sortBy should infer output element type", () => {
    type User = { readonly name: string; readonly age: number }
    const byAge = Order.by(Order.number, (user: User) => user.age)
    const byName = Order.by(Order.string, (user: User) => user.name)

    const sortUsers = Order.sortBy(byAge, byName)
    const output = sortUsers([{ name: "a", age: 1 }])

    expectTypeOf(output).toEqualTypeOf<User[]>()
  })

  it("should report type errors for incompatible sort order", () => {
    expectTypeOf(Order.number).not.toExtend<OrderType<string>>()
    // @ts-expect-error string values cannot be sorted with number order
    Order.sort(["a", "b"], Order.number)
  })

  it("should report type errors for incompatible merge order list", () => {
    type User = { readonly name: string; readonly age: number }
    const byAge = Order.by(Order.number, (user: User) => user.age)

    expectTypeOf([byAge, Order.number]).not.toExtend<ReadonlyArray<OrderType<User>>>()
    // @ts-expect-error mixed order input types are not assignable
    Order.merge([byAge, Order.number])
  })
})
