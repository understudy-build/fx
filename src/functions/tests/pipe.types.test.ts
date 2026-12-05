import { describe, it, expectTypeOf } from "vitest"

import { pipe } from "../pipe.ts"

describe("pipe type inference", () => {
  it("should infer parameter types through 2-function chain", () => {
    const result = pipe(
      5,
      (n) => n * 2, // n: number (inferred from initial value)
      (n) => n.toString(), // n: number (inferred from previous return!)
    )
    expectTypeOf(result).toBeString()
  })

  it("should infer parameter types through 3-function chain", () => {
    const result = pipe(
      5,
      (n) => n * 2, // n: number (inferred!)
      (n) => n.toString(), // n: number (inferred!)
      (s) => s.length, // s: string (inferred!)
    )
    expectTypeOf(result).toBeNumber()
  })

  it("should infer parameter types through 5-function chain", () => {
    const double = (n: number) => n * 2
    const square = (n: number) => n ** 2
    const toString = (n: number) => n.toString()
    const length = (s: string) => s.length
    const isEven = (n: number) => n % 2 === 0

    const result = pipe(3, double, square, toString, length, isEven)
    expectTypeOf(result).toBeBoolean()
  })

  it("should catch type mismatches at compile time", () => {
    const double = (n: number) => n * 2
    const length = (s: string) => s.length

    expectTypeOf(pipe(5, double)).not.toExtend<Parameters<typeof length>[0]>()
    // @ts-expect-error: number not assignable to string
    pipe(5, double, length)
  })

  it("should handle type transformations", () => {
    const result = pipe(
      42,
      (n) => n.toString(), // number -> string
      (s) => s.length, // string -> number (inferred!)
      (n) => n > 0, // number -> boolean (inferred!)
    )
    expectTypeOf(result).toBeBoolean()
  })

  it("threads Promise values as ordinary values", () => {
    const result = pipe(
      1,
      (value) => Promise.resolve(value),
      (promise) => promise.then((value) => value + 1),
    )

    expectTypeOf(result).toEqualTypeOf<Promise<number>>()
  })

  it("should handle identity function with explicit type parameter", () => {
    const identity = <T>(x: T) => x
    const double = (n: number) => n * 2

    const result = pipe(5, identity<number>, double)
    expectTypeOf(result).toBeNumber()
  })

  it("should handle object transformations", () => {
    const result = pipe(
      { name: "Alice" },
      (obj) => ({ ...obj, age: 30 }),
      (person) => person.name,
    )
    expectTypeOf(result).toBeString()
  })

  it("should handle array transformations", () => {
    const result = pipe(
      [1, 2, 3],
      (arr) => arr.map((n) => n * 2),
      (arr) => arr.reduce((a, b) => a + b, 0),
    )
    expectTypeOf(result).toBeNumber()
  })

  it("should infer types up to 15 functions", () => {
    const result = pipe(
      1,
      (n) => n + 1, // 2
      (n) => n * 2, // 4
      (n) => n + 1, // 5
      (n) => n * 2, // 10
      (n) => n + 1, // 11
      (n) => n * 2, // 22
      (n) => n + 1, // 23
      (n) => n * 2, // 46
      (n) => n + 1, // 47
      (n) => n * 2, // 94
      (n) => n + 1, // 95
      (n) => n * 2, // 190
      (n) => n + 1, // 191
      (n) => n.toString(), // "191"
      (s) => s.length, // 3
    )
    expectTypeOf(result).toBeNumber()
  })
})
