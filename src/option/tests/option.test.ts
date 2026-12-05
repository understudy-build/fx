import { describe, it, expect, expectTypeOf } from "vitest"

import { pipe } from "../../functions/pipe.ts"
import { Option } from "../index.ts"
import type { Option as OptionType } from "../option.types.ts"

describe("Option utilities", () => {
  describe("fluent pipe", () => {
    it("supports fluent pipe with no args", () => {
      const o = Option.some(5)
      expect(o.pipe()).toBe(o)
    })

    it("supports fluent pipe with single function", () => {
      const result = Option.some(5).pipe(Option.map((n) => n * 2))
      expect(result).toMatchObject({ _tag: "Some", value: 10 })
    })

    it("supports fluent pipe with multiple functions", () => {
      const result = Option.some(5).pipe(
        Option.map((n) => n * 2),
        Option.unwrapOr(0),
      )
      expect(result).toBe(10)
    })

    it("supports fluent pipe on none", () => {
      const result = Option.none<number>().pipe(Option.orElse(() => Option.some(42)))
      expect(result).toMatchObject({ _tag: "Some", value: 42 })
    })

    it("works with complex chains", () => {
      const result = Option.some(10).pipe(
        Option.filter((n) => n > 5),
        Option.map((n) => n * 2),
        Option.flatMap((n) => (n > 15 ? Option.some(n) : Option.none<number>())),
        Option.unwrapOr(0),
      )
      expect(result).toBe(20)
    })
  })

  describe("constructors", () => {
    it("some should create an option with value", () => {
      const option = Option.some(42)
      expect(option).toMatchObject({ _tag: "Some", value: 42 })
    })

    it("none should create an option with no value", () => {
      const option = Option.none()
      expect(option).toMatchObject({ _tag: "None" })
    })

    it("some should work with complex types", () => {
      const option = Option.some({ name: "Alice", age: 30 })
      expect(option).toMatchObject({ _tag: "Some", value: { name: "Alice", age: 30 } })
    })
  })

  describe("type guards", () => {
    it("isSome should return true for some options", () => {
      const option = Option.some(42)
      expect(Option.isSome(option)).toBe(true)
    })

    it("isSome should return false for none options", () => {
      const option = Option.none()
      expect(Option.isSome(option)).toBe(false)
    })

    it("isNone should return true for none options", () => {
      const option = Option.none()
      expect(Option.isNone(option)).toBe(true)
    })

    it("isNone should return false for some options", () => {
      const option = Option.some(42)
      expect(Option.isNone(option)).toBe(false)
    })

    it("isSome should narrow the type correctly", () => {
      const option = Option.some(42) as OptionType<number>
      if (!Option.isSome(option)) throw new Error("expected Some")
      expect(option.value).toBe(42)
    })

    it("isNone should narrow the type correctly", () => {
      const option = Option.none() as OptionType<number>
      if (!Option.isNone(option)) throw new Error("expected None")
      expect(option._tag).toBe("None")
    })
  })

  describe("map", () => {
    it("should transform the value", () => {
      const option = pipe(
        Option.some(5),
        Option.map((n) => n * 2),
      )
      expect(option).toMatchObject({ _tag: "Some", value: 10 })
    })

    it("should pass through none unchanged", () => {
      const option = pipe(
        Option.none<number>(),
        Option.map((n) => n * 2),
      )
      expect(option).toMatchObject({ _tag: "None" })
    })

    it("should work with type transformations", () => {
      const option = pipe(
        Option.some(42),
        Option.map((n) => n.toString()),
      )
      expect(option).toMatchObject({ _tag: "Some", value: "42" })
    })

    it("should chain multiple maps", () => {
      const option = pipe(
        Option.some(2),
        Option.map((n) => n * 2),
        Option.map((n) => n + 1),
        Option.map((n) => n.toString()),
      )
      expect(option).toMatchObject({ _tag: "Some", value: "5" })
    })
  })

  describe("flatMap", () => {
    const findUser = (id: number): OptionType<{ id: number; name: string }> =>
      id > 0 ? Option.some({ id, name: "Alice" }) : Option.none()

    it("should chain operations that return Options", () => {
      const option = pipe(
        Option.some(10),
        Option.flatMap((id) => findUser(id)),
      )
      expect(option).toMatchObject({ _tag: "Some", value: { id: 10, name: "Alice" } })
    })

    it("should propagate none from the inner operation", () => {
      const option = pipe(
        Option.some(-1),
        Option.flatMap((id) => findUser(id)),
      )
      expect(option).toMatchObject({ _tag: "None" })
    })

    it("should pass through outer none", () => {
      const option = pipe(
        Option.none<number>(),
        Option.flatMap((id) => findUser(id)),
      )
      expect(option).toMatchObject({ _tag: "None" })
    })

    it("should chain multiple flatMaps", () => {
      const option = pipe(
        Option.some(1),
        Option.flatMap((id) => findUser(id)),
        Option.flatMap((user: { id: number; name: string }) => Option.some(user.name)),
        Option.flatMap((name: string) => Option.some(name.toUpperCase())),
      )
      expect(option).toMatchObject({ _tag: "Some", value: "ALICE" })
    })

    it("should short-circuit on first none", () => {
      let called = false
      const option = pipe(
        Option.some(-1),
        Option.flatMap((id) => findUser(id)),
        Option.flatMap((user: { id: number; name: string }) => {
          called = true
          return Option.some(user.name)
        }),
      )
      expect(option).toMatchObject({ _tag: "None" })
      expect(called).toBe(false)
    })
  })

  describe("tap", () => {
    it("should call function with value but not modify option", () => {
      let tapped: number | undefined
      const option = pipe(
        Option.some(42),
        Option.tap((n) => {
          tapped = n
        }),
      )
      expect(option).toMatchObject({ _tag: "Some", value: 42 })
      expect(tapped).toBe(42)
    })

    it("should not call function for none options", () => {
      let called = false
      const option = pipe(
        Option.none<number>(),
        Option.tap(() => {
          called = true
        }),
      )
      expect(option).toMatchObject({ _tag: "None" })
      expect(called).toBe(false)
    })

    it("should work in the middle of a pipe chain", () => {
      const tapped: number[] = []
      const option = pipe(
        Option.some(5),
        Option.map((n) => n * 2),
        Option.tap((n) => tapped.push(n)),
        Option.map((n) => n + 1),
        Option.tap((n) => tapped.push(n)),
      )
      expect(option).toMatchObject({ _tag: "Some", value: 11 })
      expect(tapped).toEqual([10, 11])
    })
  })

  describe("orElse", () => {
    it("should return alternative on none", () => {
      const option = pipe(
        Option.none<number>(),
        Option.orElse(() => Option.some(42)),
      )
      expect(option).toMatchObject({ _tag: "Some", value: 42 })
    })

    it("should pass through some unchanged", () => {
      const option = pipe(
        Option.some(42),
        Option.orElse(() => Option.some(0)),
      )
      expect(option).toMatchObject({ _tag: "Some", value: 42 })
    })

    it("should chain multiple orElse calls", () => {
      const option = pipe(
        Option.none<number>(),
        Option.orElse(() => Option.none()),
        Option.orElse(() => Option.none()),
        Option.orElse(() => Option.some(999)),
      )
      expect(option).toMatchObject({ _tag: "Some", value: 999 })
    })
  })

  describe("filter", () => {
    it("should keep value when predicate passes", () => {
      const option = pipe(
        Option.some(15),
        Option.filter((n) => n > 10),
      )
      expect(option).toMatchObject({ _tag: "Some", value: 15 })
    })

    it("should convert to none when predicate fails", () => {
      const option = pipe(
        Option.some(5),
        Option.filter((n) => n > 10),
      )
      expect(option).toMatchObject({ _tag: "None" })
    })

    it("should pass through existing none", () => {
      const option = pipe(
        Option.none<number>(),
        Option.filter((n) => n > 10),
      )
      expect(option).toMatchObject({ _tag: "None" })
    })

    it("should work with complex predicates", () => {
      const option = pipe(
        Option.some({ name: "Alice", age: 25 }),
        Option.filter((user) => user.age >= 18),
      )
      expect(option).toMatchObject({ _tag: "Some", value: { name: "Alice", age: 25 } })
    })

    it("should chain multiple filters", () => {
      const option: OptionType<number> = pipe(
        Option.some(25),
        Option.filter((n) => n >= 0),
        Option.filter((n) => n <= 100),
        Option.filter((n) => n % 2 === 0),
      )
      expect(option).toMatchObject({ _tag: "None" })
    })

    it("should work in combination with map and flatMap", () => {
      const parsePositive = (s: string): OptionType<number> => {
        const n = parseInt(s, 10)
        return isNaN(n) ? Option.none() : Option.some(n)
      }

      const result = pipe(
        parsePositive("42"),
        Option.filter((n) => n > 0),
        Option.map((n) => n * 2),
        Option.unwrapOr(0),
      )
      expect(result).toBe(84)
    })
  })

  describe("unwrapOr", () => {
    it("should return the value for some", () => {
      const result = pipe(Option.some(42), Option.unwrapOr(0))
      expect(result).toBe(42)
    })

    it("should return the default for none", () => {
      const result = pipe(Option.none<number>(), Option.unwrapOr(0))
      expect(result).toBe(0)
    })

    it("should work at the end of a pipe chain", () => {
      const result = pipe(
        Option.some(10),
        Option.map((n) => n * 2),
        Option.unwrapOr(0),
      )
      expect(result).toBe(20)
    })
  })

  describe("unwrapOrElse", () => {
    it("should return the value for some", () => {
      const result = pipe(
        Option.some(42),
        Option.unwrapOrElse(() => 0),
      )
      expect(result).toBe(42)
    })

    it("should compute from function for none", () => {
      const result = pipe(
        Option.none<number>(),
        Option.unwrapOrElse(() => 42),
      )
      expect(result).toBe(42)
    })

    it("should allow computing default dynamically", () => {
      const result = pipe(
        Option.none<number>(),
        Option.unwrapOrElse(() => Math.max(10, 20)),
      )
      expect(result).toBe(20)
    })
  })

  describe("match", () => {
    it("should call some handler for some", () => {
      const result = pipe(
        Option.some(42),
        Option.match({
          Some: (n) => `Got ${n}`,
          None: () => "No value",
        }),
      )
      expect(result).toBe("Got 42")
    })

    it("should call none handler for none", () => {
      const result = pipe(
        Option.none<number>(),
        Option.match({
          Some: (n) => `Got ${n}`,
          None: () => "No value",
        }),
      )
      expect(result).toBe("No value")
    })

    it("should work with complex transformations", () => {
      const result = pipe(
        Option.some({ name: "Alice", age: 30 }),
        Option.match({
          Some: (user) => ({
            greeting: `Hello, ${user.name}!`,
            isAdult: user.age >= 18,
          }),
          None: () => ({ greeting: "Hello, stranger!", isAdult: false }),
        }),
      )
      expect(result).toEqual({ greeting: "Hello, Alice!", isAdult: true })
    })
  })

  describe("fromNullable", () => {
    it("should return some for non-null values", () => {
      const option = Option.fromNullable(42)
      expect(option).toMatchObject({ _tag: "Some", value: 42 })
    })

    it("should return none for null", () => {
      const option = Option.fromNullable(null)
      expect(option).toMatchObject({ _tag: "None" })
    })

    it("should return none for undefined", () => {
      const option = Option.fromNullable(undefined)
      expect(option).toMatchObject({ _tag: "None" })
    })

    it("should work with complex types", () => {
      const user = { name: "Alice", age: 30 }
      const option = Option.fromNullable(user)
      expect(option).toMatchObject({ _tag: "Some", value: user })
    })

    it("should work in a pipe chain", () => {
      const result = pipe(
        Option.fromNullable(42),
        Option.map((n) => n * 2),
        Option.unwrapOr(0),
      )
      expect(result).toBe(84)
    })

    it("should narrow undefined away in Some branch", () => {
      const maybeName = "Alice" as string | undefined
      const option = Option.fromNullable(maybeName)
      expect(option).toMatchObject({ _tag: "Some", value: "Alice" })

      if (Option.isSome(option)) {
        expectTypeOf(option.value).toEqualTypeOf<string>()
      }
    })

    it("should narrow nullish unions to non-nullable type", () => {
      const maybeCount = 42 as number | null | undefined
      const option = Option.fromNullable(maybeCount)
      expect(option).toMatchObject({ _tag: "Some", value: 42 })

      if (Option.isSome(option)) {
        expectTypeOf(option.value).toEqualTypeOf<number>()
      }
    })
  })

  describe("fromTry", () => {
    describe("sync functions", () => {
      it("should return some for successful function", () => {
        const option = Option.fromTry(() => ({ valid: true }))
        if (!Option.isSome(option)) throw new Error("expected Some")
        expect(option.value).toEqual({ valid: true })
      })

      it("should return some and correctly typed", () => {
        const option = Option.fromTry(() => ({ valid: true }))
        if (!Option.isSome(option)) throw new Error("expected Some")
        expect(option.value).toEqual({ valid: true })
      })

      it("should return none for throwing function", () => {
        const option = Option.fromTry((): unknown => JSON.parse("not json"))
        expect(Option.isNone(option)).toBe(true)
      })

      it("should return none for any throw", () => {
        const option = Option.fromTry((): string => {
          throw "string error"
        })
        expect(Option.isNone(option)).toBe(true)
      })

      it("should work in a pipe chain", () => {
        const result = pipe(
          Option.fromTry(() => ({ count: 5 })),
          Option.map((obj) => obj.count * 2),
          Option.unwrapOr(0),
        )
        expect(result).toBe(10)
      })
    })
  })

  describe("integration with pipe", () => {
    const findUser = (id: number): OptionType<{ id: number; name: string }> =>
      id > 0 ? Option.some({ id, name: "Alice" }) : Option.none()

    it("should work with the example from docs", () => {
      const result = pipe(
        Option.some(10),
        Option.flatMap(findUser),
        Option.map((user) => user.name),
        Option.unwrapOr("Unknown"),
      )
      expect(result).toBe("Alice")
    })

    it("should handle complex chains with none short-circuiting", () => {
      const parseAge = (input: string) => {
        const n = parseInt(input, 10)
        return isNaN(n) ? Option.none() : Option.some(n)
      }

      const result = pipe(
        parseAge("invalid"),
        Option.flatMap((age) => (age >= 18 ? Option.some(`Adult: ${age}`) : Option.none<string>())),
        Option.map((s) => s.toUpperCase()),
        Option.unwrapOr("Unknown"),
      )
      expect(result).toBe("Unknown")
    })

    it("should handle success path in complex chains", () => {
      const parseAge = (input: string): OptionType<number> => {
        const n = parseInt(input, 10)
        return isNaN(n) ? Option.none() : Option.some(n)
      }

      const result = pipe(
        parseAge("25"),
        Option.flatMap((age) => (age >= 18 ? Option.some(`Adult: ${age}`) : Option.none<string>())),
        Option.unwrapOr("Unknown"),
      )
      expect(result).toBe("Adult: 25")
    })
  })

  describe("opaque values", () => {
    it("keeps a mapped thenable inside Option", async () => {
      const result = Option.map(Option.some(5), (n) => Promise.resolve(n * 2))

      if (!Option.isSome(result)) throw new Error("expected Some")
      expect(await result.value).toBe(10)
    })
  })

  describe("all", () => {
    describe("array form", () => {
      it("returns some with all values when all are some", () => {
        const options = [Option.some(1), Option.some("hello"), Option.some(true)] as const
        const combined = Option.all(options)
        expect(combined).toMatchObject({ _tag: "Some", value: [1, "hello", true] })
      })

      it("returns none when any is none", () => {
        const options = [Option.some(1), Option.none(), Option.some(3)]
        const combined = Option.all(options)
        expect(combined).toMatchObject({ _tag: "None" })
      })

      it("short-circuits on first none", () => {
        const options = [Option.none(), Option.none()]
        const combined = Option.all(options)
        expect(combined).toMatchObject({ _tag: "None" })
      })

      it("handles empty array", () => {
        const combined = Option.all([])
        expect(combined).toMatchObject({ _tag: "Some", value: [] })
      })
    })

    describe("object form", () => {
      it("returns some with all values when all are some", () => {
        const combined = Option.all({ a: Option.some(1), b: Option.some("hello") })
        expect(combined).toMatchObject({ _tag: "Some", value: { a: 1, b: "hello" } })
      })

      it("returns none when any is none", () => {
        const combined = Option.all({ a: Option.some(1), b: Option.none(), c: Option.some(3) })
        expect(combined).toMatchObject({ _tag: "None" })
      })

      it("handles empty object", () => {
        const combined = Option.all({})
        expect(combined).toMatchObject({ _tag: "Some", value: {} })
      })
    })

    describe("with pipe", () => {
      it("works with array in pipe", () => {
        const combined = Option.all([Option.some(1), Option.some(2)] as const)
        const result = pipe(
          combined,
          Option.map((arr) => arr[0] + arr[1]),
        )
        expect(result).toMatchObject({ _tag: "Some", value: 3 })
      })

      it("works with object in pipe", () => {
        const combined = Option.all({ x: Option.some(10), y: Option.some(20) })
        const result = pipe(
          combined,
          Option.map((obj) => obj.x + obj.y),
        )
        expect(result).toMatchObject({ _tag: "Some", value: 30 })
      })
    })
  })

  describe("toResult", () => {
    it("turns Some into Ok", () => {
      expect(Option.toResult(Option.some(1), { onNone: () => "missing" })).toMatchObject({ _tag: "Ok", value: 1 })
    })

    it("turns None into the onNone error", () => {
      expect(Option.toResult(Option.none(), { onNone: () => "missing" })).toMatchObject({
        _tag: "Err",
        error: "missing",
      })
    })
  })

  describe("toUndefined", () => {
    it("returns the value for Some and undefined for None", () => {
      expect(Option.toUndefined(Option.some(0))).toBe(0)
      expect(Option.toUndefined(Option.none())).toBeUndefined()
    })
  })
})
