import { describe, expect, it } from "vitest"

import { pipe } from "../../functions/pipe.ts"
import { Order } from "../index.ts"

describe("Order utilities", () => {
  describe("instances", () => {
    it("string should compare lexicographically", () => {
      expect(Order.string("a", "b")).toBe(-1)
      expect(Order.string("b", "a")).toBe(1)
      expect(Order.string("a", "a")).toBe(0)
    })

    it("locale should normalize equal strings to 0", () => {
      const order = Order.locale("en")
      expect(order("foo", "foo")).toBe(0)
    })

    it("locale should support locale-aware ordering that differs from Order.string", () => {
      const order = Order.locale("en", { sensitivity: "base" })
      expect(Order.string("a", "A")).toBe(1)
      expect(order("a", "A")).toBe(0)
    })

    it("locale should support numeric ordering", () => {
      const order = Order.locale("en", { numeric: true })
      expect(order("2", "10")).toBe(-1)
      expect(order("10", "2")).toBe(1)
    })

    it("locale should respect explicit locale-specific ordering", () => {
      const order = Order.locale("sv")
      expect(order("ä", "z")).toBe(1)
      expect(order("z", "ä")).toBe(-1)
    })

    it("number should handle NaN and zero edge cases", () => {
      expect(Order.number(1, 2)).toBe(-1)
      expect(Order.number(2, 1)).toBe(1)
      expect(Order.number(0, -0)).toBe(0)
      expect(Order.number(Number.NaN, Number.NaN)).toBe(0)
      expect(Order.number(Number.NaN, 1)).toBe(-1)
      expect(Order.number(1, Number.NaN)).toBe(1)
    })

    it("boolean should compare false before true", () => {
      expect(Order.boolean(false, true)).toBe(-1)
      expect(Order.boolean(true, false)).toBe(1)
      expect(Order.boolean(true, true)).toBe(0)
    })

    it("bigint should compare numerically", () => {
      expect(Order.bigint(1n, 2n)).toBe(-1)
      expect(Order.bigint(2n, 1n)).toBe(1)
      expect(Order.bigint(2n, 2n)).toBe(0)
    })

    it("date should compare by timestamp", () => {
      expect(Order.date(new Date(0), new Date(1))).toBe(-1)
      expect(Order.date(new Date(1), new Date(0))).toBe(1)
      expect(Order.date(new Date(1), new Date(1))).toBe(0)
    })
  })

  describe("merge", () => {
    type User = { readonly name: string; readonly age: number }

    const byAge = Order.by(Order.number, (user: User) => user.age)
    const byName = Order.by(Order.string, (user: User) => user.name)

    const users: User[] = [
      { name: "bob", age: 30 },
      { name: "alice", age: 30 },
      { name: "zoe", age: 25 },
    ]

    it("should merge two orders (data-first)", () => {
      const sorted = users.toSorted(Order.merge(byAge, byName))
      expect(sorted).toEqual([
        { name: "zoe", age: 25 },
        { name: "alice", age: 30 },
        { name: "bob", age: 30 },
      ])
    })

    it("should merge two orders (data-last)", () => {
      const userOrder = pipe(byAge, Order.merge(byName))
      const sorted = users.toSorted(userOrder)
      expect(sorted).toEqual([
        { name: "zoe", age: 25 },
        { name: "alice", age: 30 },
        { name: "bob", age: 30 },
      ])
    })

    it("should merge iterable of orders", () => {
      const userOrder = Order.merge([byAge, byName])
      const sorted = users.toSorted(userOrder)
      expect(sorted).toEqual([
        { name: "zoe", age: 25 },
        { name: "alice", age: 30 },
        { name: "bob", age: 30 },
      ])
    })

    it("should support locale-based tie breaking in merged orders", () => {
      const byLocaleName = Order.by(Order.locale("en", { numeric: true }), (user: User) => user.name)

      const sorted = [
        { name: "item-10", age: 30 },
        { name: "item-2", age: 30 },
        { name: "item-1", age: 25 },
      ].toSorted(Order.merge(byAge, byLocaleName))

      expect(sorted).toEqual([
        { name: "item-1", age: 25 },
        { name: "item-2", age: 30 },
        { name: "item-10", age: 30 },
      ])
    })

    it("should return always-equal behavior for empty iterable", () => {
      const alwaysEqual = Order.merge<number>([])
      expect(alwaysEqual(1, 2)).toBe(0)
      expect(alwaysEqual(2, 1)).toBe(0)
      expect(alwaysEqual(2, 2)).toBe(0)
    })

    it("should be behaviorally equivalent for a single iterable order", () => {
      const merged = Order.merge([byAge])
      const a: User = { name: "a", age: 1 }
      const b: User = { name: "b", age: 2 }
      expect(merged(a, b)).toBe(byAge(a, b))
      expect(merged(b, a)).toBe(byAge(b, a))
      expect(merged(a, a)).toBe(byAge(a, a))
    })

    it("should snapshot iterable inputs so one-shot iterators remain stable", () => {
      function* generateOrders() {
        yield byAge
        yield byName
      }

      const merged = Order.merge(generateOrders())
      const first: User = { name: "alice", age: 30 }
      const second: User = { name: "bob", age: 30 }

      expect(merged(first, second)).toBe(-1)
      expect(merged(first, second)).toBe(-1)
    })
  })

  describe("structural orders", () => {
    it("tuple should compare left-to-right", () => {
      const tupleOrder = Order.tuple([Order.string, Order.number])
      expect(tupleOrder(["a", 1], ["a", 2])).toBe(-1)
      expect(tupleOrder(["a", 2], ["a", 1])).toBe(1)
      expect(tupleOrder(["a", 1], ["a", 1])).toBe(0)
      expect(tupleOrder(["a", 1], ["b", 0])).toBe(-1)
    })

    it("array should compare lexicographically, then by length", () => {
      const arrayOrder = Order.array(Order.number)
      expect(arrayOrder([1, 2], [1, 3])).toBe(-1)
      expect(arrayOrder([1, 3], [1, 2])).toBe(1)
      expect(arrayOrder([1, 2], [1, 2, 0])).toBe(-1)
      expect(arrayOrder([1, 2, 0], [1, 2])).toBe(1)
      expect(arrayOrder([1, 2], [1, 2])).toBe(0)
    })

    it("struct should compare by declaration order", () => {
      const byNameThenAge = Order.struct({
        name: Order.string,
        age: Order.number,
      })

      expect(byNameThenAge({ name: "a", age: 2 }, { name: "b", age: 1 })).toBe(-1)
      expect(byNameThenAge({ name: "b", age: 1 }, { name: "a", age: 2 })).toBe(1)
      expect(byNameThenAge({ name: "a", age: 1 }, { name: "a", age: 2 })).toBe(-1)
      expect(byNameThenAge({ name: "a", age: 2 }, { name: "a", age: 1 })).toBe(1)
      expect(byNameThenAge({ name: "a", age: 1 }, { name: "a", age: 1 })).toBe(0)
    })
  })

  describe("predicates and bounds", () => {
    it("lessThan / lessThanOrEqual", () => {
      const lt = Order.lessThan(Order.number)
      const lte = Order.lessThanOrEqual(Order.number)

      expect(lt(1, 2)).toBe(true)
      expect(lt(2, 1)).toBe(false)
      expect(lte(1, 1)).toBe(true)
      expect(lte(2, 1)).toBe(false)
    })

    it("greaterThan / greaterThanOrEqual", () => {
      const gt = Order.greaterThan(Order.number)
      const gte = Order.greaterThanOrEqual(Order.number)

      expect(gt(2, 1)).toBe(true)
      expect(gt(1, 2)).toBe(false)
      expect(gte(1, 1)).toBe(true)
      expect(gte(1, 2)).toBe(false)
    })

    it("min and max should keep first argument on ties", () => {
      type Value = { readonly score: number }
      const byScore = Order.by(Order.number, (value: Value) => value.score)
      const left: Value = { score: 1 }
      const right: Value = { score: 1 }

      const minByScore = Order.min(byScore)
      const maxByScore = Order.max(byScore)

      expect(minByScore(left, right)).toBe(left)
      expect(maxByScore(left, right)).toBe(left)
    })

    it("clamp should enforce inclusive bounds", () => {
      const clampToRange = Order.clamp(Order.number)({ minimum: 1, maximum: 5 })
      expect(clampToRange(0)).toBe(1)
      expect(clampToRange(3)).toBe(3)
      expect(clampToRange(6)).toBe(5)
    })

    it("between should be inclusive", () => {
      const isBetween = Order.between(Order.number)({ minimum: 1, maximum: 5 })
      expect(isBetween(1)).toBe(true)
      expect(isBetween(3)).toBe(true)
      expect(isBetween(5)).toBe(true)
      expect(isBetween(0)).toBe(false)
      expect(isBetween(6)).toBe(false)
    })
  })

  describe("sorting", () => {
    type Contributor = {
      readonly name: string
      readonly commits: number
    }

    const contributors: Contributor[] = [
      { name: "linus", commits: 15 },
      { name: "ada", commits: 20 },
      { name: "grace", commits: 20 },
      { name: "alan", commits: 15 },
    ]

    const expectedContributorNames = ["ada", "grace", "alan", "linus"]

    const byCommitsDescending = Order.reverse(Order.by(Order.number, (contributor: Contributor) => contributor.commits))
    const byContributorName = Order.by(Order.string, (contributor: Contributor) => contributor.name)
    const byContributionRank = Order.merge(byCommitsDescending, byContributorName)

    it("sort should return a new array and not mutate input", () => {
      const input = [3, 1, 2]
      const output = Order.sort(input, Order.number)

      expect(output).toEqual([1, 2, 3])
      expect(input).toEqual([3, 1, 2])
      expect(output).not.toBe(input)
    })

    it("sort should support non-array iterables", () => {
      const input = new Set([3, 1, 2])
      expect(Order.sort(input, Order.number)).toEqual([1, 2, 3])
    })

    it("native Array.toSorted should accept primitive orders directly", () => {
      const older = new Date("2024-01-01T00:00:00.000Z")
      const newer = new Date("2024-01-02T00:00:00.000Z")

      expect(["b", "a", "c"].toSorted(Order.string)).toEqual(["a", "b", "c"])
      expect([3, 1, 2].toSorted(Order.number)).toEqual([1, 2, 3])
      expect([true, false, true].toSorted(Order.boolean)).toEqual([false, true, true])
      expect([3n, 1n, 2n].toSorted(Order.bigint)).toEqual([1n, 2n, 3n])
      expect([newer, older].toSorted(Order.date)).toEqual([older, newer])
    })

    it("native Array.sort should accept a pre-assigned composed order", () => {
      const input = [...contributors]
      // oxlint-disable-next-line unicorn/no-array-sort -- This test documents native Array.sort interoperability.
      const output = input.sort(byContributionRank)

      expect(output).toBe(input)
      expect(output.map((contributor) => contributor.name)).toEqual(expectedContributorNames)
    })

    it("native Array.toSorted should accept a pre-assigned composed order", () => {
      const output = contributors.toSorted(byContributionRank)

      expect(output).not.toBe(contributors)
      expect(output.map((contributor) => contributor.name)).toEqual(expectedContributorNames)
      expect(contributors.map((contributor) => contributor.name)).toEqual(["linus", "ada", "grace", "alan"])
    })

    it("native Array.sort should accept inline order composition", () => {
      const input = [...contributors]

      // oxlint-disable-next-line unicorn/no-array-sort -- This test documents native Array.sort interoperability.
      input.sort(
        Order.merge(
          Order.reverse(Order.by(Order.number, (contributor: Contributor) => contributor.commits)),
          Order.by(Order.string, (contributor: Contributor) => contributor.name),
        ),
      )

      expect(input.map((contributor) => contributor.name)).toEqual(expectedContributorNames)
    })

    it("native Array.toSorted should accept inline order composition", () => {
      const output = contributors.toSorted(
        Order.merge([
          Order.reverse(Order.by(Order.number, (contributor: Contributor) => contributor.commits)),
          Order.by(Order.string, (contributor: Contributor) => contributor.name),
        ]),
      )

      expect(output.map((contributor) => contributor.name)).toEqual(expectedContributorNames)
    })

    it("sortWith should sort by projected key", () => {
      const input = [
        { name: "b", age: 2 },
        { name: "a", age: 1 },
      ]

      const output = Order.sortWith(input, (user) => user.age, Order.number)
      expect(output).toEqual([
        { name: "a", age: 1 },
        { name: "b", age: 2 },
      ])
      expect(input).toEqual([
        { name: "b", age: 2 },
        { name: "a", age: 1 },
      ])
    })

    it("sortBy should use multiple orders", () => {
      type User = { readonly name: string; readonly age: number }

      const byAge = Order.by(Order.number, (user: User) => user.age)
      const byName = Order.by(Order.string, (user: User) => user.name)

      const input: User[] = [
        { name: "bob", age: 30 },
        { name: "alice", age: 30 },
        { name: "zoe", age: 25 },
      ]

      const output = Order.sortBy(byAge, byName)(input)
      expect(output).toEqual([
        { name: "zoe", age: 25 },
        { name: "alice", age: 30 },
        { name: "bob", age: 30 },
      ])
    })

    it("sortBy with no orders should return shallow copy preserving iteration order", () => {
      const input = new Set([3, 1, 2])
      const output = Order.sortBy<number>()(input)

      expect(output).toEqual([3, 1, 2])
      expect(output).not.toBe(input)
    })
  })
})
