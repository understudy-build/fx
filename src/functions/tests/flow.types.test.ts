import { describe, it, expectTypeOf } from "vitest"

import { flow } from "../flow.ts"

describe("flow type inference", () => {
  it("should infer parameter types through 2-function chain", () => {
    const fn = flow(
      (n: number) => n * 2, // First function must be typed
      (n) => n.toString(), // n: number (inferred from previous return!)
    )
    const result = fn(5)
    expectTypeOf(result).toBeString()
  })

  it("should infer parameter types through 3-function chain", () => {
    const fn = flow(
      (n: number) => n * 2, // First function must be typed
      (n) => n.toString(), // n: number (inferred!)
      (s) => s.length, // s: string (inferred!)
    )
    const result = fn(5)
    expectTypeOf(result).toBeNumber()
  })

  it("should handle multiple arguments in first function", () => {
    const fn = flow(
      (a: number, b: number) => a + b, // Multiple args
      (n) => n.toString(), // n: number (inferred!)
      (s) => s.length, // s: string (inferred!)
    )
    const result = fn(2, 3)
    expectTypeOf(result).toBeNumber()
  })

  it("should handle rest parameters in first function", () => {
    const fn = flow(
      (...nums: number[]) => nums.reduce((a, b) => a + b, 0),
      (n) => n.toString(), // n: number (inferred!)
      (s) => s.length, // s: string (inferred!)
    )
    const result = fn(1, 2, 3, 4)
    expectTypeOf(result).toBeNumber()
  })

  it("should catch type mismatches at compile time", () => {
    const double = (n: number) => n * 2
    const length = (s: string) => s.length

    expectTypeOf(flow(double)).returns.not.toExtend<Parameters<typeof length>[0]>()
    // @ts-expect-error: number not assignable to string
    flow(double, length)
  })

  it("should handle type transformations", () => {
    const fn = flow(
      (n: number) => n.toString(), // number -> string
      (s) => s.length, // string -> number (inferred!)
      (n) => n > 0, // number -> boolean (inferred!)
    )
    const result = fn(42)
    expectTypeOf(result).toBeBoolean()
  })

  it("threads Promise values as ordinary values", () => {
    const fn = flow(
      (value: number) => Promise.resolve(value),
      (promise) => promise.then((value) => value + 1),
    )

    expectTypeOf(fn(1)).toEqualTypeOf<Promise<number>>()
  })

  it("should handle object transformations", () => {
    const fn = flow(
      (name: string) => ({ name }),
      (obj) => ({ ...obj, age: 30 }),
      (person) => person.name,
    )
    const result = fn("Alice")
    expectTypeOf(result).toBeString()
  })

  it("should handle array transformations", () => {
    const fn = flow(
      (arr: number[]) => arr.map((n) => n * 2),
      (arr) => arr.reduce((a, b) => a + b, 0),
    )
    const result = fn([1, 2, 3])
    expectTypeOf(result).toBeNumber()
  })

  it("should preserve first function's parameter types", () => {
    const fn = flow(
      (a: string, b: number, c: boolean) => `${a}-${b}-${c}`,
      (s) => s.toUpperCase(),
    )
    const result = fn("test", 42, true)
    expectTypeOf(result).toBeString()
  })

  it("should infer types up to 15 functions", () => {
    const fn = flow(
      (n: number) => n + 1, // 2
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
    const result = fn(1)
    expectTypeOf(result).toBeNumber()
  })

  it("should work with example from JSDoc", () => {
    const join = (...chars: string[]) => chars.join("")
    const fn = flow(join, parseInt)
    const result = fn("1", "2", "3")
    expectTypeOf(result).toBeNumber()
  })
})
