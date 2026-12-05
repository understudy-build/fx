import { describe, it, expect } from "vitest"

import { Option } from "../../option/index.ts"
import type { Option as OptionType } from "../../option/option.types.ts"
import { Result } from "../../result/index.ts"
import type { Result as ResultType } from "../../result/result.types.ts"
import type { Equals } from "../type-utils.types.ts"

// Helper to assert type equality at compile time
const assertType = <_T extends true>() => {}

describe("all() tuple inference", () => {
  describe("Option.all", () => {
    it("should infer tuple types for 2 elements without as const", () => {
      const result = Option.all([Option.some(1), Option.some("hello")])

      // Type should be Option<[number, string]>
      type ResultType = typeof result
      type ExpectedType = OptionType<[number, string]>
      type TestResult = Equals<ResultType, ExpectedType>
      assertType<TestResult>()

      expect(result).toMatchObject({ _tag: "Some", value: [1, "hello"] })
    })

    it("should infer tuple types for 3 elements without as const", () => {
      const result = Option.all([Option.some(1), Option.some("hello"), Option.some(true)])

      // Type should be Option<[number, string, boolean]>
      type ResultType = typeof result
      type ExpectedType = OptionType<[number, string, boolean]>
      type TestResult = Equals<ResultType, ExpectedType>
      assertType<TestResult>()

      expect(result).toMatchObject({ _tag: "Some", value: [1, "hello", true] })
    })

    it("should infer tuple types for 4 elements without as const", () => {
      const result = Option.all([Option.some(1), Option.some("hello"), Option.some(true), Option.some({ a: 1 })])

      // Type should be Option<[number, string, boolean, { a: number }]>
      type ResultType = typeof result
      type ExpectedType = OptionType<[number, string, boolean, { a: number }]>
      type TestResult = Equals<ResultType, ExpectedType>
      assertType<TestResult>()

      expect(Option.isSome(result)).toBe(true)
    })

    it("should return none when any element is none", () => {
      const result = Option.all([Option.some(1), Option.none<string>(), Option.some(true)])

      expect(Option.isNone(result)).toBe(true)
    })

    it("should work with object form", () => {
      const result = Option.all({
        num: Option.some(1),
        str: Option.some("hello"),
      })

      // Type should be Option<{ num: number, str: string }>
      if (!Option.isSome(result)) throw new Error("expected Some")
      expect(result.value).toEqual({ num: 1, str: "hello" })
    })
  })

  describe("Result.all", () => {
    it("should infer tuple types for 2 elements without as const", () => {
      const result = Result.all([Result.ok(1), Result.ok("hello")])

      // Type should be Result<[number, string], never>
      type RT = typeof result
      type ExpectedType = ResultType<[number, string], never>
      type TestResult = Equals<RT, ExpectedType>
      assertType<TestResult>()

      expect(result).toMatchObject({ _tag: "Ok", value: [1, "hello"] })
    })

    it("should infer tuple types for 3 elements with mixed error types", () => {
      const result = Result.all([
        Result.ok(1) as ResultType<number, "error1">,
        Result.ok("hello") as ResultType<string, "error2">,
        Result.ok(true) as ResultType<boolean, "error3">,
      ])

      // Type should be Result<[number, string, boolean], "error1" | "error2" | "error3">
      type RT = typeof result
      type ExpectedType = ResultType<[number, string, boolean], "error1" | "error2" | "error3">
      type TestResult = Equals<RT, ExpectedType>
      assertType<TestResult>()

      expect(Result.isOk(result)).toBe(true)
    })

    it("should infer tuple types past 6 elements without as const", () => {
      const result = Result.all([
        Result.ok(1),
        Result.ok("a"),
        Result.ok(true),
        Result.ok(2),
        Result.ok("b"),
        Result.ok(false),
        Result.err("bad" as const),
      ])

      type ExpectedType = ResultType<[number, string, boolean, number, string, boolean, never], "bad">
      assertType<Equals<typeof result, ExpectedType>>()

      expect(result).toMatchObject({ _tag: "Err", error: "bad" })
    })

    it("should infer an array type for a non-tuple input", () => {
      const inputs: ResultType<number, string>[] = [Result.ok(1), Result.ok(2)]
      const result = Result.all(inputs)

      assertType<Equals<typeof result, ResultType<number[], string>>>()

      expect(result).toMatchObject({ _tag: "Ok", value: [1, 2] })
    })

    it("should return err when any element is err", () => {
      const result = Result.all([Result.ok(1), Result.err("error") as ResultType<string, string>, Result.ok(true)])

      expect(Result.isErr(result)).toBe(true)
    })
  })
})
