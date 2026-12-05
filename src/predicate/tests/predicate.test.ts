import { describe, it, expect } from "vitest"

import { Predicate } from "../index.ts"

describe("Predicate utilities", () => {
  describe("not", () => {
    it("should negate a predicate", () => {
      const isEven = (n: number) => n % 2 === 0
      const isOdd = Predicate.not(isEven)

      expect(isOdd(1)).toBe(true)
      expect(isOdd(2)).toBe(false)
      expect(isOdd(3)).toBe(true)
    })

    it("should work with filter", () => {
      const isEven = (n: number) => n % 2 === 0
      const result = [1, 2, 3, 4, 5].filter(Predicate.not(isEven))
      expect(result).toEqual([1, 3, 5])
    })

    it("should double negate to original", () => {
      const isPositive = (n: number) => n > 0
      const notNotPositive = Predicate.not(Predicate.not(isPositive))

      expect(notNotPositive(5)).toBe(true)
      expect(notNotPositive(-5)).toBe(false)
    })
  })

  describe("and", () => {
    it("should combine predicates with AND logic", () => {
      const isPositive = (n: number) => n > 0
      const isEven = (n: number) => n % 2 === 0
      const isPositiveEven = Predicate.and(isPositive, isEven)

      expect(isPositiveEven(2)).toBe(true)
      expect(isPositiveEven(4)).toBe(true)
      expect(isPositiveEven(-2)).toBe(false)
      expect(isPositiveEven(3)).toBe(false)
    })

    it("should short-circuit on first false", () => {
      let secondCalled = false
      const first = () => false
      const second = () => {
        secondCalled = true
        return true
      }

      const combined = Predicate.and(first, second)
      combined(0)

      expect(secondCalled).toBe(false)
    })

    it("should return true for empty predicates", () => {
      const alwaysTrue = Predicate.and<number>()
      expect(alwaysTrue(42)).toBe(true)
      expect(alwaysTrue(-100)).toBe(true)
    })

    it("should work with multiple predicates", () => {
      const isPositive = (n: number) => n > 0
      const isEven = (n: number) => n % 2 === 0
      const isLessThan100 = (n: number) => n < 100

      const combined = Predicate.and(isPositive, isEven, isLessThan100)

      expect(combined(50)).toBe(true)
      expect(combined(102)).toBe(false)
      expect(combined(-2)).toBe(false)
      expect(combined(51)).toBe(false)
    })

    it("should work with single predicate", () => {
      const isPositive = (n: number) => n > 0
      const wrapped = Predicate.and(isPositive)

      expect(wrapped(5)).toBe(true)
      expect(wrapped(-5)).toBe(false)
    })
  })

  describe("or", () => {
    it("should combine predicates with OR logic", () => {
      const isZero = (n: number) => n === 0
      const isNegative = (n: number) => n < 0
      const isNotPositive = Predicate.or(isZero, isNegative)

      expect(isNotPositive(0)).toBe(true)
      expect(isNotPositive(-5)).toBe(true)
      expect(isNotPositive(5)).toBe(false)
    })

    it("should short-circuit on first true", () => {
      let secondCalled = false
      const first = () => true
      const second = () => {
        secondCalled = true
        return false
      }

      const combined = Predicate.or(first, second)
      combined(0)

      expect(secondCalled).toBe(false)
    })

    it("should return false for empty predicates", () => {
      const alwaysFalse = Predicate.or<number>()
      expect(alwaysFalse(42)).toBe(false)
      expect(alwaysFalse(-100)).toBe(false)
    })

    it("should work with multiple predicates", () => {
      const isZero = (n: number) => n === 0
      const isOne = (n: number) => n === 1
      const isTwo = (n: number) => n === 2

      const isZeroOneOrTwo = Predicate.or(isZero, isOne, isTwo)

      expect(isZeroOneOrTwo(0)).toBe(true)
      expect(isZeroOneOrTwo(1)).toBe(true)
      expect(isZeroOneOrTwo(2)).toBe(true)
      expect(isZeroOneOrTwo(3)).toBe(false)
    })
  })

  describe("every", () => {
    it("should return true when all elements match", () => {
      const isPositive = (n: number) => n > 0
      const allPositive = Predicate.every(isPositive)

      expect(allPositive([1, 2, 3])).toBe(true)
    })

    it("should return false when any element fails", () => {
      const isPositive = (n: number) => n > 0
      const allPositive = Predicate.every(isPositive)

      expect(allPositive([1, -2, 3])).toBe(false)
    })

    it("should return true for empty array (vacuous truth)", () => {
      const isPositive = (n: number) => n > 0
      const allPositive = Predicate.every(isPositive)

      expect(allPositive([])).toBe(true)
    })

    it("should work with objects", () => {
      type User = { name: string; age: number }
      const isAdult = (u: User) => u.age >= 18
      const allAdults = Predicate.every(isAdult)

      expect(
        allAdults([
          { name: "Alice", age: 25 },
          { name: "Bob", age: 30 },
        ]),
      ).toBe(true)
      expect(
        allAdults([
          { name: "Alice", age: 25 },
          { name: "Charlie", age: 15 },
        ]),
      ).toBe(false)
    })
  })

  describe("any", () => {
    it("should return true when any element matches", () => {
      const isNegative = (n: number) => n < 0
      const hasNegative = Predicate.any(isNegative)

      expect(hasNegative([1, -2, 3])).toBe(true)
    })

    it("should return false when no element matches", () => {
      const isNegative = (n: number) => n < 0
      const hasNegative = Predicate.any(isNegative)

      expect(hasNegative([1, 2, 3])).toBe(false)
    })

    it("should return false for empty array", () => {
      const isNegative = (n: number) => n < 0
      const hasNegative = Predicate.any(isNegative)

      expect(hasNegative([])).toBe(false)
    })
  })

  describe("noneOf", () => {
    it("should return true when no element matches", () => {
      const isNegative = (n: number) => n < 0
      const noNegatives = Predicate.noneOf(isNegative)

      expect(noNegatives([1, 2, 3])).toBe(true)
    })

    it("should return false when any element matches", () => {
      const isNegative = (n: number) => n < 0
      const noNegatives = Predicate.noneOf(isNegative)

      expect(noNegatives([1, -2, 3])).toBe(false)
    })

    it("should return true for empty array (vacuous truth)", () => {
      const isNegative = (n: number) => n < 0
      const noNegatives = Predicate.noneOf(isNegative)

      expect(noNegatives([])).toBe(true)
    })

    it("should be equivalent to not(any(predicate))", () => {
      const isNegative = (n: number) => n < 0
      const noNegatives = Predicate.noneOf(isNegative)
      const notSomeNegative = Predicate.not(Predicate.any(isNegative))

      const testCases = [[1, 2, 3], [1, -2, 3], [], [-1, -2]]

      for (const arr of testCases) {
        expect(noNegatives(arr)).toBe(notSomeNegative(arr))
      }
    })
  })

  describe("and with refinements", () => {
    it("should combine refinements", () => {
      const isString = (v: unknown): v is string => typeof v === "string"
      const isNotEmpty = (v: string): v is `${string}${string}` => v.length > 0

      const isNonEmptyString = Predicate.and(isString, isNotEmpty)

      expect(isNonEmptyString("hello")).toBe(true)
      expect(isNonEmptyString("")).toBe(false)
    })

    it("should short-circuit on first false", () => {
      let secondCalled = false
      const first = (_v: unknown): _v is string => false
      const second = (_v: unknown): _v is string => {
        secondCalled = true
        return true
      }

      Predicate.and(first, second)("test")

      expect(secondCalled).toBe(false)
    })
  })

  describe("or with refinements", () => {
    it("should combine refinements with OR logic", () => {
      const isString = (v: unknown): v is string => typeof v === "string"
      const isNumber = (v: unknown): v is number => typeof v === "number"

      const isStringOrNumber = Predicate.or(isString, isNumber)

      expect(isStringOrNumber("hello")).toBe(true)
      expect(isStringOrNumber(42)).toBe(true)
      expect(isStringOrNumber(true)).toBe(false)
      expect(isStringOrNumber(null)).toBe(false)
    })

    it("should short-circuit on first true", () => {
      let secondCalled = false
      const first = (_v: unknown): _v is string => true
      const second = (_v: unknown): _v is string => {
        secondCalled = true
        return false
      }

      Predicate.or(first, second)("test")

      expect(secondCalled).toBe(false)
    })
  })

  describe("constant", () => {
    it("should return constant true", () => {
      const alwaysTrue = Predicate.constant<number>(true)

      expect(alwaysTrue(0)).toBe(true)
      expect(alwaysTrue(-100)).toBe(true)
      expect(alwaysTrue(Infinity)).toBe(true)
    })

    it("should return constant false", () => {
      const alwaysFalse = Predicate.constant<string>(false)

      expect(alwaysFalse("anything")).toBe(false)
      expect(alwaysFalse("")).toBe(false)
    })

    it("should work with any type", () => {
      const trueForObjects = Predicate.constant<{ a: number }>(true)
      expect(trueForObjects({ a: 1 })).toBe(true)
    })
  })

  describe("equals", () => {
    it("should check strict equality for primitives", () => {
      const isZero = Predicate.equals(0)
      const isHello = Predicate.equals("hello")

      expect(isZero(0)).toBe(true)
      expect(isZero(1)).toBe(false)
      expect(isHello("hello")).toBe(true)
      expect(isHello("world")).toBe(false)
    })

    it("should use reference equality for objects", () => {
      const obj = { a: 1 }
      const isObj = Predicate.equals(obj)

      expect(isObj(obj)).toBe(true)
      expect(isObj({ a: 1 })).toBe(false) // different reference
    })

    it("should work with null and undefined", () => {
      const isNull = Predicate.equals<null | undefined>(null)
      const isUndefined = Predicate.equals<null | undefined>(undefined)

      expect(isNull(null)).toBe(true)
      expect(isNull(undefined)).toBe(false)
      expect(isUndefined(undefined)).toBe(true)
      expect(isUndefined(null)).toBe(false)
    })

    it("should distinguish NaN", () => {
      const isNaN = Predicate.equals(NaN)
      // NaN !== NaN in JavaScript
      expect(isNaN(NaN)).toBe(false)
    })
  })

  describe("contains", () => {
    it("should ignore case by default", () => {
      const containsConnection = Predicate.contains("connection refused")

      expect(containsConnection("Database connection refused by host")).toBe(true)
      expect(containsConnection("Database CONNECTION REFUSED by host")).toBe(true)
      expect(containsConnection("authentication failed")).toBe(false)
    })

    it("should support explicit case-sensitive matching", () => {
      const containsHeader = Predicate.contains("Content-Type", { case: "sensitive" })

      expect(containsHeader("Content-Type: application/json")).toBe(true)
      expect(containsHeader("content-type: application/json")).toBe(false)
    })

    it("should support explicit case-insensitive matching", () => {
      const containsHeader = Predicate.contains("Content-Type", { case: "insensitive" })

      expect(containsHeader("Content-Type: application/json")).toBe(true)
      expect(containsHeader("content-type: application/json")).toBe(true)
    })

    it("should preserve String.includes empty-substring semantics", () => {
      const containsEmptyString = Predicate.contains("")

      expect(containsEmptyString("anything")).toBe(true)
      expect(containsEmptyString("")).toBe(true)
    })

    it("should compose for matching any substring", () => {
      const isConnectionFailure = Predicate.or(Predicate.contains("connection refused"), Predicate.contains("timeout"))

      expect(isConnectionFailure("database connection REFUSED")).toBe(true)
      expect(isConnectionFailure("request TIMEOUT after 5s")).toBe(true)
      expect(isConnectionFailure("syntax error")).toBe(false)
    })
  })

  describe("integration with filter", () => {
    it("should compose complex predicates for filtering", () => {
      type User = { name: string; age: number; verified: boolean }

      const users: User[] = [
        { name: "Alice", age: 25, verified: true },
        { name: "Bob", age: 17, verified: true },
        { name: "Charlie", age: 30, verified: false },
        { name: "Diana", age: 22, verified: true },
      ]

      const isAdult = (u: User) => u.age >= 18
      const isVerified = (u: User) => u.verified

      const canAccess = Predicate.and(isAdult, isVerified)

      const result = users.filter(canAccess)
      expect(result.map((u) => u.name)).toEqual(["Alice", "Diana"])
    })

    it("should work with not and array methods", () => {
      const numbers = [1, -2, 3, -4, 5, -6]

      const isNegative = (n: number) => n < 0
      const positives = numbers.filter(Predicate.not(isNegative))

      expect(positives).toEqual([1, 3, 5])
    })

    it("should combine multiple predicates with or", () => {
      const numbers = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

      const isZero = Predicate.equals(0)
      const isTen = Predicate.equals(10)
      const isFive = Predicate.equals(5)

      const isSpecial = Predicate.or(isZero, isFive, isTen)
      const special = numbers.filter(isSpecial)

      expect(special).toEqual([0, 5, 10])
    })
  })

  describe("composition patterns", () => {
    it("should compose predicates with nested and/or", () => {
      const isPositive = (n: number) => n > 0
      const isEven = (n: number) => n % 2 === 0
      const isLarge = (n: number) => n > 100

      // (positive AND even) OR large
      const combined = Predicate.or(Predicate.and(isPositive, isEven), isLarge)

      expect(combined(4)).toBe(true) // positive and even
      expect(combined(3)).toBe(false) // positive but odd
      expect(combined(-4)).toBe(false) // even but negative
      expect(combined(150)).toBe(true) // large
      expect(combined(101)).toBe(true) // large and odd
    })

    it("should work with array predicates in combination", () => {
      const isPositive = (n: number) => n > 0
      const isEven = (n: number) => n % 2 === 0

      const allPositive = Predicate.every(isPositive)
      const hasEven = Predicate.any(isEven)

      const validArray = Predicate.and(allPositive, hasEven)

      expect(validArray([1, 2, 3])).toBe(true) // all positive, has even
      expect(validArray([1, 3, 5])).toBe(false) // all positive, no even
      expect(validArray([-1, 2, 3])).toBe(false) // has negative
    })
  })
})
