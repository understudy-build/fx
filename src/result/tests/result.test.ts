import { describe, it, expect } from "vitest"

import { pipe } from "../../functions/pipe.ts"
import { Result } from "../index.ts"
import type { Result as ResultType } from "../result.types.ts"

describe("Result utilities", () => {
  describe("fluent pipe", () => {
    it("supports fluent pipe with no args", () => {
      const r = Result.ok(5)
      expect(r.pipe()).toBe(r)
    })

    it("supports fluent pipe with single function", () => {
      const result = Result.ok(5).pipe(Result.map((n) => n * 2))
      expect(result).toMatchObject({ _tag: "Ok", value: 10 })
    })

    it("supports fluent pipe with multiple functions", () => {
      const result = Result.ok(5).pipe(
        Result.map((n) => n * 2),
        Result.unwrapOr(0),
      )
      expect(result).toBe(10)
    })

    it("supports fluent pipe on error results", () => {
      const result = Result.err("oops").pipe(Result.mapErr((e) => `Error: ${e}`))
      expect(result).toMatchObject({ _tag: "Err", error: "Error: oops" })
    })

    it("works with complex chains", () => {
      const result = Result.ok(10).pipe(
        Result.filter(
          (n) => n > 5,
          () => "too small",
        ),
        Result.map((n) => n * 2),
        Result.flatMap((n) => (n > 15 ? Result.ok(n) : Result.err("still too small"))),
        Result.unwrapOr(0),
      )
      expect(result).toBe(20)
    })
  })

  describe("constructors", () => {
    it("ok should create a success result", () => {
      const result = Result.ok(42)
      expect(result).toMatchObject({ _tag: "Ok", value: 42 })
    })

    it("err should create an error result", () => {
      const result = Result.err("something went wrong")
      expect(result).toMatchObject({ _tag: "Err", error: "something went wrong" })
    })

    it("ok should work with complex types", () => {
      const result = Result.ok({ name: "Alice", age: 30 })
      expect(result).toMatchObject({ _tag: "Ok", value: { name: "Alice", age: 30 } })
    })

    it("err should work with complex error types", () => {
      const result = Result.err({ code: 404, message: "Not found" })
      expect(result).toMatchObject({ _tag: "Err", error: { code: 404, message: "Not found" } })
    })
  })

  describe("type guards", () => {
    it("isOk should return true for success results", () => {
      const result = Result.ok(42)
      expect(Result.isOk(result)).toBe(true)
    })

    it("isOk should return false for error results", () => {
      const result = Result.err("oops")
      expect(Result.isOk(result)).toBe(false)
    })

    it("isErr should return true for error results", () => {
      const result = Result.err("oops")
      expect(Result.isErr(result)).toBe(true)
    })

    it("isErr should return false for success results", () => {
      const result = Result.ok(42)
      expect(Result.isErr(result)).toBe(false)
    })

    it("isOk should narrow the type correctly", () => {
      const result = Result.ok(42) as ResultType<number, string>
      if (!Result.isOk(result)) throw new Error("expected Ok")
      expect(result.value).toBe(42)
    })

    it("isErr should narrow the type correctly", () => {
      const result = Result.err("oops") as ResultType<number, string>
      if (!Result.isErr(result)) throw new Error("expected Err")
      expect(result.error).toBe("oops")
    })
  })

  describe("map", () => {
    it("should transform the success value", () => {
      const result = pipe(
        Result.ok(5),
        Result.map((n) => n * 2),
      )
      expect(result).toMatchObject({ _tag: "Ok", value: 10 })
    })

    it("should pass through errors unchanged", () => {
      const result = pipe(
        Result.err("oops") as ResultType<number, string>,
        Result.map((n) => n * 2),
      )
      expect(result).toMatchObject({ _tag: "Err", error: "oops" })
    })

    it("should work with type transformations", () => {
      const result = pipe(
        Result.ok(42),
        Result.map((n) => n.toString()),
      )
      expect(result).toMatchObject({ _tag: "Ok", value: "42" })
    })

    it("should chain multiple maps", () => {
      const result = pipe(
        Result.ok(2),
        Result.map((n) => n * 2),
        Result.map((n) => n + 1),
        Result.map((n) => n.toString()),
      )
      expect(result).toMatchObject({ _tag: "Ok", value: "5" })
    })
  })

  describe("mapErr", () => {
    it("should transform the error value", () => {
      const result = pipe(
        Result.err("oops"),
        Result.mapErr((e) => ({ message: e })),
      )
      expect(result).toMatchObject({ _tag: "Err", error: { message: "oops" } })
    })

    it("should pass through success unchanged", () => {
      const result = pipe(
        Result.ok(42) as ResultType<number, string>,
        Result.mapErr((e) => ({ message: e })),
      )
      expect(result).toMatchObject({ _tag: "Ok", value: 42 })
    })

    it("should transform complex error types", () => {
      const result = pipe(
        Result.err({ code: 404, message: "Not found" }),
        Result.mapErr((e) => `Error ${e.code}: ${e.message}`),
      )
      expect(result).toMatchObject({ _tag: "Err", error: "Error 404: Not found" })
    })
  })

  describe("flatMap", () => {
    const divide = (a: number, b: number) => (b === 0 ? Result.err("division by zero") : Result.ok(a / b))

    it("should chain operations that return Results", () => {
      const result = pipe(
        Result.ok(10),
        Result.flatMap((n) => divide(n, 2)),
      )
      expect(result).toMatchObject({ _tag: "Ok", value: 5 })
    })

    it("should propagate errors from the inner operation", () => {
      const result = pipe(
        Result.ok(10),
        Result.flatMap((n) => divide(n, 0)),
      )
      expect(result).toMatchObject({ _tag: "Err", error: "division by zero" })
    })

    it("should pass through outer errors", () => {
      const result = pipe(
        Result.err("outer error") as ResultType<number, string>,
        Result.flatMap((n) => divide(n, 2)),
      )
      expect(result).toMatchObject({ _tag: "Err", error: "outer error" })
    })

    it("should chain multiple flatMaps", () => {
      const result = pipe(
        Result.ok(100),
        Result.flatMap((n) => divide(n, 2)),
        Result.flatMap((n) => divide(n, 5)),
        Result.flatMap((n) => divide(n, 2)),
      )
      expect(result).toMatchObject({ _tag: "Ok", value: 5 })
    })

    it("should short-circuit on first error", () => {
      let called = false
      const result = pipe(
        Result.ok(10),
        Result.flatMap((n) => divide(n, 0)),
        Result.flatMap((n) => {
          called = true
          return Result.ok(n * 2)
        }),
      )
      expect(result).toMatchObject({ _tag: "Err", error: "division by zero" })
      expect(called).toBe(false)
    })
  })

  describe("tap", () => {
    it("should call function with value but not modify result", () => {
      let tapped: number | undefined
      const result = pipe(
        Result.ok(42),
        Result.tap((n) => {
          tapped = n
        }),
      )
      expect(result).toMatchObject({ _tag: "Ok", value: 42 })
      expect(tapped).toBe(42)
    })

    it("should not call function for error results", () => {
      let called = false
      const result = pipe(
        Result.err("oops") as ResultType<number, string>,
        Result.tap(() => {
          called = true
        }),
      )
      expect(result).toMatchObject({ _tag: "Err", error: "oops" })
      expect(called).toBe(false)
    })

    it("should work in the middle of a pipe chain", () => {
      const tapped: number[] = []
      const result = pipe(
        Result.ok(5),
        Result.map((n) => n * 2),
        Result.tap((n) => tapped.push(n)),
        Result.map((n) => n + 1),
        Result.tap((n) => tapped.push(n)),
      )
      expect(result).toMatchObject({ _tag: "Ok", value: 11 })
      expect(tapped).toEqual([10, 11])
    })
  })

  describe("orElse", () => {
    it("should return alternative on error", () => {
      const result = pipe(
        Result.err("oops") as ResultType<number, string>,
        Result.orElse(() => Result.ok(42)),
      )
      expect(result).toMatchObject({ _tag: "Ok", value: 42 })
    })

    it("should pass through success unchanged", () => {
      const result = pipe(
        Result.ok(42) as ResultType<number, string>,
        Result.orElse(() => Result.ok(0)),
      )
      expect(result).toMatchObject({ _tag: "Ok", value: 42 })
    })

    it("should receive the error value", () => {
      const result = pipe(
        Result.err({ code: 404 }),
        Result.orElse((e) => Result.ok(e.code)),
      )
      expect(result).toMatchObject({ _tag: "Ok", value: 404 })
    })

    it("should allow returning a different error", () => {
      const result = pipe(
        Result.err("original"),
        Result.orElse(() => Result.err("fallback error")),
      )
      expect(result).toMatchObject({ _tag: "Err", error: "fallback error" })
    })

    it("should chain multiple orElse calls", () => {
      const result = pipe(
        Result.err("first") as ResultType<number, string>,
        Result.orElse(() => Result.err("second")),
        Result.orElse(() => Result.err("third")),
        Result.orElse(() => Result.ok(999)),
      )
      expect(result).toMatchObject({ _tag: "Ok", value: 999 })
    })
  })

  describe("filter", () => {
    it("should keep value when predicate passes", () => {
      const result = pipe(
        Result.ok(15),
        Result.filter(
          (n) => n > 10,
          (n) => `${n} is too small`,
        ),
      )
      expect(result).toMatchObject({ _tag: "Ok", value: 15 })
    })

    it("should convert to error when predicate fails", () => {
      const result = pipe(
        Result.ok(5),
        Result.filter(
          (n) => n > 10,
          (n) => `${n} is too small`,
        ),
      )
      expect(result).toMatchObject({ _tag: "Err", error: "5 is too small" })
    })

    it("should pass through existing errors", () => {
      const result = pipe(
        Result.err("original error") as ResultType<number, string>,
        Result.filter(
          (n) => n > 10,
          (n) => `${n} is too small`,
        ),
      )
      expect(result).toMatchObject({ _tag: "Err", error: "original error" })
    })

    it("should work with complex error types", () => {
      const result = pipe(
        Result.ok({ name: "Alice", age: 16 }),
        Result.filter(
          (user) => user.age >= 18,
          (user) => ({ code: "UNDERAGE", user }),
        ),
      )
      expect(result).toMatchObject({
        _tag: "Err",
        error: { code: "UNDERAGE", user: { name: "Alice", age: 16 } },
      })
    })

    it("should chain multiple filters", () => {
      const result = pipe(
        Result.ok(25),
        Result.filter(
          (n) => n >= 0,
          () => "must be non-negative",
        ),
        Result.filter(
          (n) => n <= 100,
          () => "must be at most 100",
        ),
        Result.filter(
          (n) => n % 2 === 0,
          () => "must be even",
        ),
      )
      expect(result).toMatchObject({ _tag: "Err", error: "must be even" })
    })

    it("should work in combination with map and flatMap", () => {
      const parsePositive = (s: string): ResultType<number, string> => {
        const n = parseInt(s, 10)
        return isNaN(n) ? Result.err("not a number") : Result.ok(n)
      }

      const result = pipe(
        parsePositive("42"),
        Result.filter(
          (n) => n > 0,
          () => "must be positive",
        ),
        Result.map((n) => n * 2),
        Result.unwrapOr(0),
      )
      expect(result).toBe(84)
    })

    it("should support union error types", () => {
      type ValidationError = { type: "validation"; message: string }
      type FilterError = { type: "filter"; reason: string }

      const result = pipe(
        Result.ok(5) as ResultType<number, ValidationError>,
        Result.filter(
          (n) => n > 10,
          (): FilterError => ({ type: "filter", reason: "too small" }),
        ),
      )

      expect(result).toMatchObject({ _tag: "Err", error: { type: "filter", reason: "too small" } })
    })
  })

  describe("unwrapOr", () => {
    it("should return the value for success", () => {
      const result = pipe(Result.ok(42), Result.unwrapOr(0))
      expect(result).toBe(42)
    })

    it("should return the default for errors", () => {
      const result = pipe(Result.err("oops") as ResultType<number, string>, Result.unwrapOr(0))
      expect(result).toBe(0)
    })

    it("should work at the end of a pipe chain", () => {
      const result = pipe(
        Result.ok(10),
        Result.map((n) => n * 2),
        Result.unwrapOr(0),
      )
      expect(result).toBe(20)
    })
  })

  describe("unwrapOrElse", () => {
    it("should return the value for success", () => {
      const result = pipe(
        Result.ok(42),
        Result.unwrapOrElse(() => 0),
      )
      expect(result).toBe(42)
    })

    it("should compute from the error for failures", () => {
      const result = pipe(
        Result.err({ code: 404 }),
        Result.unwrapOrElse((e) => e.code),
      )
      expect(result).toBe(404)
    })

    it("should allow transforming error to a message", () => {
      const result = pipe(
        Result.err({ code: 500, message: "Server error" }),
        Result.unwrapOrElse((e) => `Error ${e.code}: ${e.message}`),
      )
      expect(result).toBe("Error 500: Server error")
    })
  })

  describe("match", () => {
    it("should call Ok handler for success", () => {
      const result = pipe(
        Result.ok(42),
        Result.match({
          Ok: (n) => `Got ${n}`,
          Err: (e) => `Error: ${e}`,
        }),
      )
      expect(result).toBe("Got 42")
    })

    it("should call Err handler for errors", () => {
      const result = pipe(
        Result.err("oops"),
        Result.match({
          Ok: (n) => `Got ${n}`,
          Err: (e) => `Error: ${e}`,
        }),
      )
      expect(result).toBe("Error: oops")
    })

    it("should work with complex transformations", () => {
      const result = pipe(
        Result.ok({ name: "Alice", age: 30 }),
        Result.match({
          Ok: (user) => ({ greeting: `Hello, ${user.name}!`, isAdult: user.age >= 18 }),
          Err: () => ({ greeting: "Hello, stranger!", isAdult: false }),
        }),
      )
      expect(result).toEqual({ greeting: "Hello, Alice!", isAdult: true })
    })
  })

  describe("fromTry", () => {
    describe("sync functions", () => {
      it("should return ok for successful function", () => {
        const result = Result.fromTry((): { valid: boolean } => JSON.parse('{"valid": true}'))
        if (!Result.isOk(result)) throw new Error("expected Ok")
        expect(result.value).toEqual({ valid: true })
      })

      it("should return ok and correctly typed", () => {
        const result = Result.fromTry(() => ({ valid: true }))
        if (!Result.isOk(result)) throw new Error("expected Ok")
        expect(result.value).toEqual({ valid: true })
      })

      it("fails with a ThrownError whose cause is the thrown Error", () => {
        const thrown = new SyntaxError("Unexpected token n")

        const result = Result.fromTry((): unknown => {
          throw thrown
        })

        expect(result).toMatchObject({ _tag: "Err", error: { _tag: "ThrownError" } })
        const error = Result.isErr(result) ? result.error : undefined
        expect(Result.ThrownError.is(error)).toBe(true)
        expect(error?.cause).toBe(thrown)
        expect(error?.message).toBe("Unexpected token n")
        expect(error?.stack).toContain("\n  Caused by: SyntaxError: Unexpected token n\n")
      })

      it("keeps a thrown non-Error value as the cause", () => {
        const thrown = { code: "E_LIMIT", retryAfter: 30 }

        const result = Result.fromTry((): string => {
          throw thrown
        })

        const error = Result.isErr(result) ? result.error : undefined
        expect(error?.cause).toBe(thrown)
        expect(error?.message).toBe('{"code":"E_LIMIT","retryAfter":30}')
        expect(JSON.parse(JSON.stringify(error))).toMatchObject({ _tag: "ThrownError", cause: thrown })
      })

      it("describes a thrown string as the message", () => {
        const result = Result.fromTry((): string => {
          throw "string error"
        })

        expect(result).toMatchObject({ _tag: "Err", error: { message: "string error", cause: "string error" } })
      })

      it("should work in a pipe chain", () => {
        const result = pipe(
          Result.fromTry((): { count: number } => JSON.parse('{"count": 5}')),
          Result.map((obj) => obj.count * 2),
          Result.unwrapOr(0),
        )
        expect(result).toBe(10)
      })
    })

    describe("object form", () => {
      it("should return ok for successful function with custom catch", () => {
        const result = Result.fromTry({
          try: () => 42,
          catch: (e) => ({ type: "CustomError" as const, message: String(e) }),
        })
        expect(result).toMatchObject({ _tag: "Ok", value: 42 })
      })

      it("should map error with custom catch on throw", () => {
        const result = Result.fromTry({
          try: (): number => {
            throw new Error("boom")
          },
          catch: (e) => ({ type: "CustomError" as const, message: String(e) }),
        })
        if (!Result.isErr(result)) throw new Error("expected Err")
        expect(result.error.type).toBe("CustomError")
        expect(result.error.message).toContain("boom")
      })

      it("should not wrap error as Error when using custom catch", () => {
        const result = Result.fromTry({
          try: (): number => {
            throw "string error"
          },
          catch: (e) => `caught: ${String(e)}`,
        })
        expect(result).toMatchObject({ _tag: "Err", error: "caught: string error" })
      })

      it("lets a throwing catch handler escape", () => {
        const handlerFailure = new Error("catch handler bug")

        const run = () =>
          Result.fromTry({
            try: (): number => {
              throw new Error("boom")
            },
            catch: () => {
              throw handlerFailure
            },
          })

        expect(run).toThrow(handlerFailure)
      })

      it("should call finally on sync success", () => {
        let finallyCalled = false
        const result = Result.fromTry({
          try: () => 42,
          catch: String,
          finally: () => {
            finallyCalled = true
          },
        })
        expect(result).toMatchObject({ _tag: "Ok", value: 42 })
        expect(finallyCalled).toBe(true)
      })

      it("should call finally on sync error", () => {
        let finallyCalled = false
        const result = Result.fromTry({
          try: (): number => {
            throw new Error("boom")
          },
          catch: String,
          finally: () => {
            finallyCalled = true
          },
        })
        expect(Result.isErr(result)).toBe(true)
        expect(finallyCalled).toBe(true)
      })
    })
  })

  describe("tapErr", () => {
    it("calls the function with the error and returns the Result unchanged", () => {
      const seen: string[] = []
      const input = Result.err("missing")

      const result = Result.tapErr(input, (error) => seen.push(error))

      expect(result).toBe(input)
      expect(seen).toEqual(["missing"])
    })

    it("does not call the function for success", () => {
      const seen: unknown[] = []

      pipe(
        Result.ok(1),
        Result.tapErr((error) => seen.push(error)),
      )

      expect(seen).toEqual([])
    })
  })

  describe("mapBoth", () => {
    const handlers = { ok: (n: number) => n + 1, err: (msg: string) => msg.toUpperCase() }

    it("maps the success value", () => {
      expect(Result.mapBoth(Result.ok(1), handlers)).toMatchObject({ _tag: "Ok", value: 2 })
    })

    it("maps the error value in data-last form", () => {
      expect(pipe(Result.err("missing"), Result.mapBoth(handlers))).toMatchObject({ _tag: "Err", error: "MISSING" })
    })
  })

  describe("fromNullable", () => {
    it("keeps present values, including falsy ones", () => {
      expect(Result.fromNullable(0, { onNull: () => "missing" })).toMatchObject({ _tag: "Ok", value: 0 })
    })

    it.each([null, undefined])("turns %s into the onNull error", (value) => {
      expect(Result.fromNullable(value, { onNull: () => "missing" })).toMatchObject({ _tag: "Err", error: "missing" })
    })
  })

  describe("toOption", () => {
    it("turns Ok into Some and Err into None", () => {
      expect(Result.toOption(Result.ok(1))).toMatchObject({ _tag: "Some", value: 1 })
      expect(Result.toOption(Result.err("missing"))).toMatchObject({ _tag: "None" })
    })
  })

  describe("integration with pipe", () => {
    const divide = (a: number, b: number): ResultType<number, string> =>
      b === 0 ? Result.err("division by zero") : Result.ok(a / b)

    it("should work with the example from docs", () => {
      const result = pipe(
        divide(10, 2),
        Result.map((n) => n * 2),
        Result.flatMap((n) => divide(n, 2)),
        Result.unwrapOr(0),
      )
      expect(result).toBe(5)
    })

    it("should handle error path from docs example", () => {
      type ApiError = { code: number; message: string }
      type User = { name: string }

      const fetchUser = (id: number): ResultType<User, ApiError> =>
        id < 0 ? Result.err({ code: 404, message: "User not found" }) : Result.ok({ name: "Alice" })

      const result = pipe(
        fetchUser(-1),
        Result.mapErr((apiErr) => ({ reason: `API failed: ${apiErr.message}` })),
        Result.match({
          Ok: (user) => `Welcome, ${user.name}`,
          Err: (error) => `Error: ${error.reason}`,
        }),
      )
      expect(result).toBe("Error: API failed: User not found")
    })

    it("should handle complex chains with error short-circuiting", () => {
      const parseAge = (input: string): ResultType<number, string> => {
        const n = parseInt(input, 10)
        return isNaN(n) ? Result.err("Invalid number") : Result.ok(n)
      }

      const result = pipe(
        parseAge("invalid"),
        Result.flatMap((age): ResultType<string, string> =>
          age >= 18 ? Result.ok(`Adult: ${age}`) : Result.err("Must be 18+"),
        ),
        Result.map((s) => s.toUpperCase()),
        Result.unwrapOr("Unknown"),
      )
      expect(result).toBe("Unknown")
    })

    it("should handle success path in complex chains", () => {
      const parseAge = (input: string): ResultType<number, string> => {
        const n = parseInt(input, 10)
        return isNaN(n) ? Result.err("Invalid number") : Result.ok(n)
      }

      const result = pipe(
        parseAge("25"),
        Result.flatMap((age): ResultType<string, string> =>
          age >= 18 ? Result.ok(`Adult: ${age}`) : Result.err("Must be 18+"),
        ),
        Result.unwrapOr("Unknown"),
      )
      expect(result).toBe("Adult: 25")
    })
  })

  describe("opaque values", () => {
    it("keeps a mapped thenable inside Result", async () => {
      const result = Result.map(Result.ok(5), (n) => Promise.resolve(n * 2))

      if (!Result.isOk(result)) throw new Error("expected Ok")
      expect(await result.value).toBe(10)
    })
  })

  describe("all", () => {
    describe("array form", () => {
      it("returns ok with all values when all succeed", () => {
        const results = [Result.ok(1), Result.ok("hello"), Result.ok(true)] as const
        const combined = Result.all(results)
        expect(combined).toMatchObject({ _tag: "Ok", value: [1, "hello", true] })
      })

      it("returns first error when any fails", () => {
        const results = [Result.ok(1), Result.err("fail"), Result.ok(3)]
        const combined = Result.all(results)
        expect(combined).toMatchObject({ _tag: "Err", error: "fail" })
      })

      it("short-circuits on first error", () => {
        const results = [Result.err("first"), Result.err("second")]
        const combined = Result.all(results)
        expect(combined).toMatchObject({ _tag: "Err", error: "first" })
      })

      it("handles empty array", () => {
        const combined = Result.all([])
        expect(combined).toMatchObject({ _tag: "Ok", value: [] })
      })
    })

    describe("object form", () => {
      it("returns ok with all values when all succeed", () => {
        const combined = Result.all({ a: Result.ok(1), b: Result.ok("hello") })
        expect(combined).toMatchObject({ _tag: "Ok", value: { a: 1, b: "hello" } })
      })

      it("returns first error when any fails", () => {
        const combined = Result.all({ a: Result.ok(1), b: Result.err("fail"), c: Result.ok(3) })
        expect(combined).toMatchObject({ _tag: "Err", error: "fail" })
      })

      it("handles empty object", () => {
        const combined = Result.all({})
        expect(combined).toMatchObject({ _tag: "Ok", value: {} })
      })
    })

    describe("with pipe", () => {
      it("works with array in pipe", () => {
        const combined = Result.all([Result.ok(1), Result.ok(2)] as const)
        const result = pipe(
          combined,
          Result.map((arr) => arr[0] + arr[1]),
        )
        expect(result).toMatchObject({ _tag: "Ok", value: 3 })
      })

      it("works with object in pipe", () => {
        const combined = Result.all({ x: Result.ok(10), y: Result.ok(20) })
        const result = pipe(
          combined,
          Result.map((obj) => obj.x + obj.y),
        )
        expect(result).toMatchObject({ _tag: "Ok", value: 30 })
      })
    })
  })
})
