import { describe, it, expect } from "vitest"

import type {
  Equals,
  IsNever,
  IsAny,
  IsUnknown,
  UnionToIntersection,
  Head,
  Tail,
  Last,
  Init,
  Length,
  Prettify,
  DeepPartial,
  DeepRequired,
  DeepReadonly,
  KeysOfType,
  Merge,
} from "../type-utils.types.ts"

// Helper to assert type equality at compile time
const assertType = <_T extends true>() => {}

describe("type-utils.types", () => {
  describe("IsNever", () => {
    it("should detect never type", () => {
      type Test1 = Equals<IsNever<never>, true>
      assertType<Test1>()

      type Test2 = Equals<IsNever<string>, false>
      assertType<Test2>()

      type Test3 = Equals<IsNever<unknown>, false>
      assertType<Test3>()

      expect(true).toBe(true)
    })
  })

  describe("IsAny", () => {
    it("should detect any type", () => {
      // oxlint-disable-next-line no-explicit-any
      type Test1 = Equals<IsAny<any>, true>
      assertType<Test1>()

      type Test2 = Equals<IsAny<unknown>, false>
      assertType<Test2>()

      type Test3 = Equals<IsAny<string>, false>
      assertType<Test3>()

      expect(true).toBe(true)
    })
  })

  describe("IsUnknown", () => {
    it("should detect unknown type", () => {
      type Test1 = Equals<IsUnknown<unknown>, true>
      assertType<Test1>()

      // oxlint-disable-next-line no-explicit-any
      type Test2 = Equals<IsUnknown<any>, false>
      assertType<Test2>()

      type Test3 = Equals<IsUnknown<string>, false>
      assertType<Test3>()

      expect(true).toBe(true)
    })
  })

  describe("Equals", () => {
    it("should check type equality", () => {
      type Test1 = Equals<string, string>
      assertType<Test1>()

      // Test2 is false because string !== number - verified at compile time
      type Test2 = Equals<string, number>
      const test2: Test2 = false as const
      expect(test2).toBe(false)

      type Test3 = Equals<{ a: 1 }, { a: 1 }>
      assertType<Test3>()

      expect(true).toBe(true)
    })
  })

  describe("UnionToIntersection", () => {
    it("should convert union to intersection", () => {
      type Test1 = UnionToIntersection<{ a: 1 } | { b: 2 }>
      type Expected1 = { a: 1 } & { b: 2 }
      type TestResult1 = Equals<Test1, Expected1>
      assertType<TestResult1>()

      expect(true).toBe(true)
    })
  })

  describe("Tuple utilities", () => {
    it("Head should get first element", () => {
      type Test1 = Equals<Head<[1, 2, 3]>, 1>
      assertType<Test1>()

      type Test2 = Equals<Head<["a", "b"]>, "a">
      assertType<Test2>()

      expect(true).toBe(true)
    })

    it("Tail should get all but first element", () => {
      type Test1 = Equals<Tail<[1, 2, 3]>, [2, 3]>
      assertType<Test1>()

      type Test2 = Equals<Tail<["a", "b"]>, ["b"]>
      assertType<Test2>()

      expect(true).toBe(true)
    })

    it("Last should get last element", () => {
      type Test1 = Equals<Last<[1, 2, 3]>, 3>
      assertType<Test1>()

      type Test2 = Equals<Last<["a", "b"]>, "b">
      assertType<Test2>()

      expect(true).toBe(true)
    })

    it("Init should get all but last element", () => {
      type Test1 = Equals<Init<[1, 2, 3]>, [1, 2]>
      assertType<Test1>()

      type Test2 = Equals<Init<["a", "b"]>, ["a"]>
      assertType<Test2>()

      expect(true).toBe(true)
    })

    it("Length should get tuple length", () => {
      type Test1 = Equals<Length<[1, 2, 3]>, 3>
      assertType<Test1>()

      type Test2 = Equals<Length<[]>, 0>
      assertType<Test2>()

      expect(true).toBe(true)
    })
  })

  describe("Object utilities", () => {
    it("Prettify should flatten type display", () => {
      type Test1 = Prettify<{ a: 1 } & { b: 2 }>
      // Prettify creates an equivalent but "flattened" type
      const test1: Test1 = { a: 1, b: 2 }

      expect(test1).toEqual({ a: 1, b: 2 })
    })

    it("DeepPartial should make all properties optional deeply", () => {
      type Input = { a: { b: { c: number } } }
      type Test1 = DeepPartial<Input>

      const test1: Test1 = {}
      const test2: Test1 = { a: {} }
      const test3: Test1 = { a: { b: {} } }
      const test4: Test1 = { a: { b: { c: 1 } } }

      expect(test1).toEqual({})
      expect(test2).toEqual({ a: {} })
      expect(test3).toEqual({ a: { b: {} } })
      expect(test4).toEqual({ a: { b: { c: 1 } } })
    })

    it("DeepRequired should make all properties required deeply", () => {
      type Input = { a?: { b?: { c?: number } } }
      type Test1 = DeepRequired<Input>

      const test1: Test1 = { a: { b: { c: 1 } } }
      expect(test1).toEqual({ a: { b: { c: 1 } } })
    })

    it("DeepReadonly should make all properties readonly deeply", () => {
      type Input = { a: { b: number } }
      type Test1 = DeepReadonly<Input>

      const test1: Test1 = { a: { b: 1 } }
      // @ts-expect-error - Should not allow mutation at compile time
      // oxlint-disable-next-line unicorn/no-immediate-mutation
      test1.a = { b: 2 }
      // @ts-expect-error - Should not allow nested mutation at compile time
      test1.a.b = 2

      // Note: TypeScript's readonly is compile-time only, runtime mutation still works
      // The test verifies that the type system catches the errors
      expect(test1.a.b).toBe(2) // Runtime value after mutation
    })

    it("KeysOfType should get keys matching a value type", () => {
      type Input = { a: string; b: number; c: string }
      type Test1 = KeysOfType<Input, string>
      type Expected1 = "a" | "c"
      type TestResult1 = Equals<Test1, Expected1>
      assertType<TestResult1>()

      expect(true).toBe(true)
    })

    it("Merge should combine objects with B overwriting A", () => {
      type A = { a: 1; b: 2 }
      type B = { b: 3; c: 4 }
      type Test1 = Merge<A, B>

      const test1: Test1 = { a: 1, b: 3, c: 4 }
      expect(test1).toEqual({ a: 1, b: 3, c: 4 })
    })
  })
})
