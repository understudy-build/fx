import { describe, it, expect } from "vitest"

import { flow } from "../flow.ts"

describe("flow", () => {
  describe("synchronous operations", () => {
    it("should execute a single function", () => {
      const double = (n: number) => n * 2
      const result = flow(double)(5)
      expect(result).toBe(10)
    })

    it("should chain two functions", () => {
      const double = (n: number) => n * 2
      const addOne = (n: number) => n + 1
      const result = flow(double, addOne)(5)
      expect(result).toBe(11)
    })

    it("should chain multiple functions", () => {
      const double = (n: number) => n * 2
      const square = (n: number) => n ** 2
      const addOne = (n: number) => n + 1
      const result = flow(double, square, addOne)(3)
      // 3 -> 6 -> 36 -> 37
      expect(result).toBe(37)
    })

    it("should pass multiple arguments to the first function", () => {
      const join = (...chars: string[]) => chars.join("")
      const toUpperCase = (s: string) => s.toUpperCase()
      const result = flow(join, toUpperCase)("a", "b", "c")
      expect(result).toBe("ABC")
    })

    it("should work with the example from docs: join then parseInt", () => {
      const join = (...chars: string[]) => chars.join("")
      const result = flow(join, parseInt)("1", "2", "3")
      expect(result).toBe(123)
    })

    it("should work with repeated function application", () => {
      const square = (n: number) => n ** 2
      const result = flow(square, square, square)(2)
      // 2 -> 4 -> 16 -> 256
      expect(result).toBe(256)
    })

    it("should handle type transformations", () => {
      const toString = (n: number) => n.toString()
      const length = (s: string) => s.length
      const result = flow(toString, length)(12345)
      expect(result).toBe(5)
    })

    it("should handle object transformations", () => {
      const createPerson = (name: string) => ({ name, age: 0 })
      const setAge = (person: { name: string; age: number }) => ({ ...person, age: 30 })
      const getName = (person: { name: string; age: number }) => person.name

      const result = flow(createPerson, setAge, getName)("Alice")
      expect(result).toBe("Alice")
    })

    it("should handle array operations", () => {
      const toArray = (n: number) => Array.from({ length: n }, (_, i) => i)
      const sum = (arr: number[]) => arr.reduce((a, b) => a + b, 0)
      const result = flow(toArray, sum)(5)
      // [0, 1, 2, 3, 4] -> 10
      expect(result).toBe(10)
    })
  })

  describe("edge cases", () => {
    it("passes Promise values through without awaiting them", () => {
      const promise = Promise.resolve(1)
      const inspect = flow(
        () => promise,
        (value) => value,
      )

      expect(inspect()).toBe(promise)
    })

    it("should handle functions returning null", () => {
      const returnNull = () => null
      const isNull = (v: null) => v === null
      const result = flow(returnNull, isNull)()
      expect(result).toBe(true)
    })

    it("should handle functions returning undefined", () => {
      const returnUndefined = () => undefined
      const isUndefined = (v: undefined) => v === undefined
      const result = flow(returnUndefined, isUndefined)()
      expect(result).toBe(true)
    })

    it("should handle functions with no arguments", () => {
      const getFortyTwo = () => 42
      const double = (n: number) => n * 2
      const result = flow(getFortyTwo, double)()
      expect(result).toBe(84)
    })

    it("should handle identity function", () => {
      const identity = <T>(x: T) => x
      const double = (n: number) => n * 2
      const result = flow(identity<number>, double)(5)
      expect(result).toBe(10)
    })

    it("should handle functions returning boolean", () => {
      const isPositive = (n: number) => n > 0
      const negate = (b: boolean) => !b
      const result = flow(isPositive, negate)(5)
      expect(result).toBe(false)
    })
  })
})
