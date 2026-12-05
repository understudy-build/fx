import { describe, it, expect } from "vitest"

import { pipe } from "../pipe.ts"

describe("pipe", () => {
  describe("synchronous operations", () => {
    it("should execute a single function", () => {
      const double = (n: number) => n * 2
      const result = pipe(5, double)
      expect(result).toBe(10)
    })

    it("should chain two functions", () => {
      const double = (n: number) => n * 2
      const addOne = (n: number) => n + 1
      const result = pipe(5, double, addOne)
      expect(result).toBe(11)
    })

    it("should chain multiple functions", () => {
      const double = (n: number) => n * 2
      const square = (n: number) => n ** 2
      const addOne = (n: number) => n + 1
      const result = pipe(3, double, square, addOne)
      // 3 -> 6 -> 36 -> 37
      expect(result).toBe(37)
    })

    it("should work with the example from docs: double, square, half", () => {
      const double = (n: number) => n * 2
      const square = (n: number) => n ** 2
      const half = (n: number) => n / 2
      const result = pipe(2, double, square, half)
      // 2 -> 4 -> 16 -> 8
      expect(result).toBe(8)
    })

    it("should work with repeated function application", () => {
      const square = (n: number) => n ** 2
      const result = pipe(2, square, square, square)

      // 2 -> 4 -> 16 -> 256
      expect(result).toBe(256)
    })

    it("should handle type transformations", () => {
      const toString = (n: number) => n.toString()
      const length = (s: string) => s.length
      const result = pipe(12345, toString, length)
      expect(result).toBe(5)
    })

    it("should handle object transformations", () => {
      const createPerson = (name: string) => ({ name, age: 0 })
      const setAge = (person: { name: string; age: number }) => ({ ...person, age: 30 })
      const getName = (person: { name: string; age: number }) => person.name

      const result = pipe("Alice", createPerson, setAge, getName)
      expect(result).toBe("Alice")
    })

    it("should handle array operations", () => {
      const toArray = (n: number) => Array.from({ length: n }, (_, i) => i)
      const sum = (arr: number[]) => arr.reduce((a, b) => a + b, 0)
      const result = pipe(5, toArray, sum)
      // [0, 1, 2, 3, 4] -> 10
      expect(result).toBe(10)
    })

    it("should handle string manipulation", () => {
      const toUpperCase = (s: string) => s.toUpperCase()
      const addExclamation = (s: string) => `${s}!`
      const result = pipe("hello", toUpperCase, addExclamation)
      expect(result).toBe("HELLO!")
    })
  })

  describe("edge cases", () => {
    it("passes Promise values through without awaiting them", () => {
      const promise = Promise.resolve(1)
      const result = pipe(promise, (value) => value)

      expect(result).toBe(promise)
    })

    it("should handle functions returning null", () => {
      const toNull = () => null
      const isNull = (v: null) => v === null
      const result = pipe(42, toNull, isNull)
      expect(result).toBe(true)
    })

    it("should handle functions returning undefined", () => {
      const toUndefined = () => undefined
      const isUndefined = (v: undefined) => v === undefined
      const result = pipe(42, toUndefined, isUndefined)
      expect(result).toBe(true)
    })

    it("should handle identity function", () => {
      const identity = <T>(x: T) => x
      const double = (n: number) => n * 2
      const result = pipe(5, identity<number>, double)
      expect(result).toBe(10)
    })

    it("should handle functions returning boolean", () => {
      const isPositive = (n: number) => n > 0
      const negate = (b: boolean) => !b
      const result = pipe(5, isPositive, negate)
      expect(result).toBe(false)
    })

    it("should handle zero as initial value", () => {
      const addOne = (n: number) => n + 1
      const double = (n: number) => n * 2
      const result = pipe(0, addOne, double)
      expect(result).toBe(2)
    })

    it("should handle empty string as initial value", () => {
      const addPrefix = (s: string) => `prefix-${s}`
      const toUpperCase = (s: string) => s.toUpperCase()
      const result = pipe("", addPrefix, toUpperCase)
      expect(result).toBe("PREFIX-")
    })

    it("should handle object as initial value", () => {
      const addAge = (person: { name: string }) => ({ ...person, age: 25 })
      const getAge = (person: { name: string; age: number }) => person.age
      const result = pipe({ name: "Bob" }, addAge, getAge)
      expect(result).toBe(25)
    })

    it("should handle array as initial value", () => {
      const double = (arr: number[]) => arr.map((n) => n * 2)
      const sum = (arr: number[]) => arr.reduce((a, b) => a + b, 0)
      const result = pipe([1, 2, 3], double, sum)
      expect(result).toBe(12)
    })
  })
})
