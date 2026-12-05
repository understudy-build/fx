import { describe, it, expect } from "vitest"

import type { Fx } from "../../fx/fx.types.ts"
import type { Option } from "../../option/option.types.ts"
import type { Result } from "../../result/result.types.ts"
import type { Equals } from "../type-utils.types.ts"
import type { Unify, UnifyOption, UnifyResult, UnifyFx } from "../unify.types.ts"

// Helper to assert type equality at compile time
const assertType = <_T extends true>() => {}

describe("unify.types", () => {
  describe("UnifyOption", () => {
    it("should unify Option unions", () => {
      type Test1 = UnifyOption<Option<1> | Option<2>>
      type Expected1 = Option<1 | 2>
      type TestResult1 = Equals<Test1, Expected1>
      assertType<TestResult1>()

      type Test2 = UnifyOption<Option<string> | Option<number>>
      type Expected2 = Option<string | number>
      type TestResult2 = Equals<Test2, Expected2>
      assertType<TestResult2>()

      expect(true).toBe(true)
    })
  })

  describe("UnifyResult", () => {
    it("should unify Result unions - value types are unified", () => {
      type Test1 = UnifyResult<Result<1, "a"> | Result<2, "b">>
      // The unified result should have value type 1 | 2 and error type "a" | "b"
      // We test that the type is assignable rather than exact equality
      // because Result includes Fx, Pipeable, etc.
      type UnifiedResult = Test1
      type _CheckValue = UnifiedResult extends Result<infer V, infer _E> ? V : never
      type _CheckError = UnifiedResult extends Result<infer _V, infer E> ? E : never

      // Verify the extracted types
      type ValueTest = Equals<_CheckValue, 1 | 2>
      type ErrorTest = Equals<_CheckError, "a" | "b">
      assertType<ValueTest>()
      assertType<ErrorTest>()

      expect(true).toBe(true)
    })
  })

  describe("UnifyFx", () => {
    it("should unify Fx unions - all type parameters are unified", () => {
      type Test1 = UnifyFx<Fx<1, "e1", "r1"> | Fx<2, "e2", "r2">>
      // Extract the types to verify unification worked
      type _CheckA = Test1 extends Fx<infer A, infer _E, infer _R> ? A : never
      type _CheckE = Test1 extends Fx<infer _A, infer E, infer _R> ? E : never
      type _CheckR = Test1 extends Fx<infer _A, infer _E, infer R> ? R : never

      type ATest = Equals<_CheckA, 1 | 2>
      type ETest = Equals<_CheckE, "e1" | "e2">
      type RTest = Equals<_CheckR, "r1" | "r2">
      assertType<ATest>()
      assertType<ETest>()
      assertType<RTest>()

      expect(true).toBe(true)
    })
  })

  describe("Unify dispatcher", () => {
    it("should detect Option and unify", () => {
      type Test1 = Unify<Option<string> | Option<number>>
      type Expected1 = Option<string | number>
      type TestResult1 = Equals<Test1, Expected1>
      assertType<TestResult1>()

      expect(true).toBe(true)
    })

    it("should detect Result and unify", () => {
      // Using distinct error types that don't extend each other
      type Test1 = Unify<Result<string, "error1"> | Result<number, "error2">>
      // Extract the types to verify unification worked
      type _CheckValue = Test1 extends Result<infer V, infer _E> ? V : never
      type _CheckError = Test1 extends Result<infer _V, infer E> ? E : never

      type ValueTest = Equals<_CheckValue, string | number>
      type ErrorTest = Equals<_CheckError, "error1" | "error2">
      assertType<ValueTest>()
      assertType<ErrorTest>()

      expect(true).toBe(true)
    })

    it("should pass through non-container types", () => {
      type Test1 = Unify<string | number>
      type Expected1 = string | number
      type TestResult1 = Equals<Test1, Expected1>
      assertType<TestResult1>()

      expect(true).toBe(true)
    })
  })
})
