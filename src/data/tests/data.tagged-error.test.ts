import { describe, it, expect, expectTypeOf } from "vitest"

import { Data } from "../../data/index.ts"
import { Exit } from "../../exit/index.ts"
import { Fx } from "../../fx/index.ts"
import { Result } from "../../result/index.ts"
import type { Result as ResultType } from "../../result/result.types.ts"

describe("TaggedError class factory", () => {
  describe("class creation", () => {
    it("should be exposed via Data namespace", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}

      const error = new NotFoundError({ id: "123" })

      expect(error._tag).toBe("NotFoundError")
      expect(error.id).toBe("123")
    })

    it("should create an error class with data", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}

      const error = new NotFoundError({ id: "123" })

      expect(error._tag).toBe("NotFoundError")
      expect(error.id).toBe("123")
      expect(error.name).toBe("NotFoundError")
      expect(error.message).toBe("NotFoundError")
    })

    it("should create an error class without data", () => {
      class UnauthorizedError extends Data.TaggedError("UnauthorizedError") {}

      const error = new UnauthorizedError()

      expect(error._tag).toBe("UnauthorizedError")
      expect(error.name).toBe("UnauthorizedError")
    })

    it("should create errors with multiple data fields", () => {
      class ValidationError extends Data.TaggedError("ValidationError")<{
        field: string
        message: string
        code: number
      }> {}

      const error = new ValidationError({
        field: "email",
        message: "Invalid email format",
        code: 400,
      })

      expect(error._tag).toBe("ValidationError")
      expect(error.field).toBe("email")
      expect(error.message).toBe("Invalid email format")
      expect(error.code).toBe(400)
    })
  })

  describe("Error inheritance", () => {
    it("should be instanceof Error", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}

      const error = new NotFoundError({ id: "123" })

      expect(error instanceof Error).toBe(true)
      expect(error instanceof NotFoundError).toBe(true)
    })

    it("should have a stack trace", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}

      const error = new NotFoundError({ id: "123" })

      expect(error.stack).toBeDefined()
      expect(typeof error.stack).toBe("string")
    })

    it("should support custom class methods", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {
        getFormattedMessage(): string {
          return `Resource not found: ${this.id}`
        }
      }

      const error = new NotFoundError({ id: "user-123" })

      expect(error.getFormattedMessage()).toBe("Resource not found: user-123")
    })
  })

  describe("message", () => {
    it("takes the payload's message", () => {
      class QueryFailed extends Data.TaggedError("QueryFailed")<{ query: string; message: string }> {}

      const error = new QueryFailed({ query: "select 1", message: "orders lookup failed" })

      expect(error.message).toBe("orders lookup failed")
      expect(String(error)).toBe("QueryFailed: orders lookup failed")
      expect(error.stack).toMatch(/^QueryFailed: orders lookup failed\n/u)
    })

    it("falls back to the tag when the payload has no message", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string; message?: string }> {}

      const error = new NotFoundError({ id: "123" })

      expect(error.message).toBe("NotFoundError")
      expect(String(error)).toBe("NotFoundError: NotFoundError")
    })
  })

  describe("cause", () => {
    it("joins the native cause chain", () => {
      class QueryFailed extends Data.TaggedError("QueryFailed")<{ cause: unknown }> {}
      const cause = new Error("connection refused")

      const error = new QueryFailed({ cause })

      expect(error.cause).toBe(cause)
      expect(Object.getOwnPropertyDescriptor(error, "cause")?.value).toBe(cause)
    })

    it("appends the cause's stack as an indented Caused by block", () => {
      class QueryFailed extends Data.TaggedError("QueryFailed")<{ cause: unknown }> {}
      const cause = new Error("connection refused")

      const error = new QueryFailed({ cause })

      const [own, appended] = String(error.stack).split("\n  Caused by: ")
      expect(own).toMatch(/^QueryFailed: QueryFailed\n {4}at /u)
      expect(appended).toBe(String(cause.stack).replaceAll("\n", "\n  "))
    })

    it("nests the Caused by blocks of a tagged cause", () => {
      class SocketClosed extends Data.TaggedError("SocketClosed")<{ cause: unknown }> {}
      class QueryFailed extends Data.TaggedError("QueryFailed")<{ cause: unknown }> {}

      const error = new QueryFailed({ cause: new SocketClosed({ cause: new Error("reset by peer") }) })

      expect(error.stack).toContain("\n  Caused by: SocketClosed: SocketClosed\n")
      expect(error.stack).toContain("\n    Caused by: Error: reset by peer\n")
    })

    it("describes a cause that is not an Error", () => {
      class Rejected extends Data.TaggedError("Rejected")<{ cause: unknown }> {}
      const cyclic: Record<string, unknown> = {}
      cyclic["self"] = cyclic

      expect(new Rejected({ cause: "timeout" }).stack).toMatch(/\n {2}Caused by: timeout$/u)
      expect(new Rejected({ cause: { code: 503 } }).stack).toMatch(/\n {2}Caused by: \{"code":503\}$/u)
      expect(new Rejected({ cause: cyclic }).stack).toMatch(/\n {2}Caused by: \[object Object\]$/u)
      expect(new Rejected({ cause: Object.create(null) }).stack).toMatch(/\n {2}Caused by: \{\}$/u)
    })

    it("leaves the stack and cause alone when the payload has no cause", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string; cause?: unknown }> {}

      const error = new NotFoundError({ id: "123" })

      expect(error.stack).not.toContain("Caused by")
      expect(Object.hasOwn(error, "cause")).toBe(false)
    })
  })

  describe("toJSON", () => {
    it("keeps the tag, name, message, stack and payload", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string; scope: { team: string } }> {}
      const error = new NotFoundError({ id: "123", scope: { team: "core" } })

      const json: unknown = JSON.parse(JSON.stringify(error))

      expect(json).toEqual({
        _tag: "NotFoundError",
        name: "NotFoundError",
        message: "NotFoundError",
        stack: error.stack,
        id: "123",
        scope: { team: "core" },
      })
    })

    it("serializes the cause chain recursively", () => {
      class SocketClosed extends Data.TaggedError("SocketClosed")<{ port: number; cause: unknown }> {}
      class QueryFailed extends Data.TaggedError("QueryFailed")<{ message: string; cause: unknown }> {}
      const reset = new Error("reset by peer", { cause: "ECONNRESET" })
      const closed = new SocketClosed({ port: 5432, cause: reset })
      const error = new QueryFailed({ message: "orders lookup failed", cause: closed })

      const json: unknown = JSON.parse(JSON.stringify(error))

      expect(json).toEqual({
        _tag: "QueryFailed",
        name: "QueryFailed",
        message: "orders lookup failed",
        stack: error.stack,
        cause: {
          _tag: "SocketClosed",
          name: "SocketClosed",
          message: "SocketClosed",
          stack: closed.stack,
          port: 5432,
          cause: { name: "Error", message: "reset by peer", stack: reset.stack, cause: "ECONNRESET" },
        },
      })
    })

    it("serializes Error payload fields", () => {
      class Rejected extends Data.TaggedError("Rejected")<{ reason: unknown }> {}
      const reason = new TypeError("not a number")

      const json = new Rejected({ reason }).toJSON()

      expect(json["reason"]).toEqual({ name: "TypeError", message: "not a number", stack: reason.stack })
    })

    it("stops at a cyclic cause chain", () => {
      class Looped extends Data.TaggedError("Looped")<{ cause: unknown }> {}
      const first = new Error("first")
      const second = new Error("second", { cause: first })
      first.cause = second

      const json = new Looped({ cause: first }).toJSON()

      expect(json.cause).toEqual({
        name: "Error",
        message: "first",
        stack: first.stack,
        cause: { name: "Error", message: "second", stack: second.stack, cause: "[Circular]" },
      })
    })
  })

  describe("is", () => {
    it("checks for one class", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}
      class ValidationError extends Data.TaggedError("ValidationError")<{ field: string }> {}
      class MissingUser extends NotFoundError {}

      expect(NotFoundError.is(new NotFoundError({ id: "123" }))).toBe(true)
      expect(NotFoundError.is(new MissingUser({ id: "123" }))).toBe(true)
      expect(NotFoundError.is(new ValidationError({ field: "email" }))).toBe(false)
      expect(NotFoundError.is({ _tag: "NotFoundError", id: "123" })).toBe(false)
    })

    it("checks for any tagged error", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}
      const forged = Object.assign(new Error("forged"), { _tag: "NotFoundError" })

      expect(Data.TaggedError.is(new NotFoundError({ id: "123" }))).toBe(true)
      expect(Data.TaggedError.is(new Error("boom"))).toBe(false)
      expect(Data.TaggedError.is(forged)).toBe(false)
      expect(Data.TaggedError.is({ _tag: "NotFoundError", toJSON: () => ({}) })).toBe(false)
    })
  })

  describe("reserved payload keys", () => {
    it("keeps the identity when an untyped caller passes reserved keys", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}
      const untyped = NotFoundError as unknown as new (data: object) => NotFoundError

      const error = new untyped({ id: "123", _tag: "Other", name: "Other", toJSON: () => "shadowed" })

      expect(error).toMatchObject({ _tag: "NotFoundError", name: "NotFoundError" })
      expect(error.toJSON()).toMatchObject({ _tag: "NotFoundError", name: "NotFoundError", id: "123" })
    })
  })

  describe("static _tag", () => {
    it("should have static _tag on class", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}

      expect(NotFoundError._tag).toBe("NotFoundError")
    })
  })

  describe("Yieldable protocol", () => {
    it("should implement Symbol.iterator for direct yielding", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}

      const error = new NotFoundError({ id: "123" })

      expect(typeof error[Symbol.iterator]).toBe("function")
    })

    it("should short-circuit Do computation when yielded directly", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}

      const computation = Fx.gen(function* () {
        yield* new NotFoundError({ id: "123" })
        return "should not reach"
      })

      const exit = Fx.runSync(computation)
      expect(Exit.isErr(exit)).toBe(true)
      if (!Exit.isErr(exit)) throw new Error("expected Err")
      expect(exit.error._tag).toBe("NotFoundError")
      expect((exit.error as NotFoundError).id).toBe("123")
    })

    it("should work in Do computation with conditional yield", () => {
      class UnauthorizedError extends Data.TaggedError("UnauthorizedError") {}

      function checkPermission(isAdmin: boolean) {
        return Fx.gen(function* () {
          if (!isAdmin) {
            yield* new UnauthorizedError()
          }
          return "authorized"
        })
      }

      const authorizedExit = Fx.runSync(checkPermission(true))
      expect(Exit.isOk(authorizedExit)).toBe(true)
      if (!Exit.isOk(authorizedExit)) throw new Error("expected Ok")
      expect(authorizedExit.value).toBe("authorized")

      const unauthorizedExit = Fx.runSync(checkPermission(false))
      expect(Exit.isErr(unauthorizedExit)).toBe(true)
      if (!Exit.isErr(unauthorizedExit)) throw new Error("expected Err")
      expect(unauthorizedExit.error._tag).toBe("UnauthorizedError")
    })
  })

  describe("integration with Result", () => {
    it("should work with Result.err", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}

      const result: ResultType<string, NotFoundError> = Result.err(new NotFoundError({ id: "123" }))

      expect(Result.isErr(result)).toBe(true)
      if (!Result.isErr(result)) throw new Error("expected Err")
      expect(result.error._tag).toBe("NotFoundError")
      expect(result.error.id).toBe("123")
    })

    it("should work in Do computation returning Result", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}

      function findValue(id: string): ResultType<number, NotFoundError> {
        if (id === "valid") return Result.ok(42)
        return Result.err(new NotFoundError({ id }))
      }

      const computation = Fx.gen(function* () {
        const a = yield* findValue("valid")
        const b = yield* findValue("invalid")
        return a + b
      })

      const exit = Fx.runSync(computation)
      expect(Exit.isErr(exit)).toBe(true)
      if (!Exit.isErr(exit)) throw new Error("expected Err")
      const err = exit.error as unknown as NotFoundError
      expect(err._tag).toBe("NotFoundError")
      expect(err.id).toBe("invalid")
    })
  })

  describe("const factory typing", () => {
    it("exports tagged error helper types", () => {
      const NotFound = Data.TaggedError("NotFound")<{ id: string }>
      const error = new NotFound({ id: "x" })

      type NotFoundClass = Data.TaggedErrorClass<"NotFound", { id: string }>
      type NotFoundInstance = Data.TaggedErrorInstance<"NotFound", { id: string }>

      const cls: NotFoundClass = NotFound
      const err: NotFoundInstance = error

      expectTypeOf<Data.TagOf<typeof NotFound>>().toEqualTypeOf<"NotFound">()
      expectTypeOf<Data.TagOf<typeof error>>().toEqualTypeOf<"NotFound">()
      expectTypeOf<Data.PayloadOf<typeof error>>().toEqualTypeOf<Readonly<{ id: string }>>()
      expect(cls._tag).toBe("NotFound")
      expect(err.id).toBe("x")
    })

    it("preserves payload fields through Fx.gen and Data.match", () => {
      const UnauthorizedError = Data.TaggedError("UnauthorizedError")<{ resourceId: string[]; message: string }>

      const computation = Fx.gen(function* () {
        return yield* Fx.err(new UnauthorizedError({ resourceId: ["user-1", "team-1"], message: "Unauthorized" }))
      })

      const exit = Fx.runSync(computation)

      Data.match(exit, {
        Ok: () => undefined,
        Defect: () => undefined,
        Interrupted: () => undefined,
        Err: ({ error }) =>
          Data.match(error, {
            UnauthorizedError: (e) => {
              expectTypeOf(e.resourceId).toEqualTypeOf<string[]>()
              expectTypeOf(e.message).toEqualTypeOf<string>()
              return e.resourceId
            },
          }),
      })
    })
  })

  describe("union types and pattern matching", () => {
    it("should enable pattern matching with switch", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}
      class ValidationError extends Data.TaggedError("ValidationError")<{ field: string }> {}
      class DbError extends Data.TaggedError("DbError")<{ query: string }> {}

      type AppError = NotFoundError | ValidationError | DbError

      function handleError(error: AppError): string {
        switch (error._tag) {
          case "NotFoundError":
            return `Not found: ${error.id}`
          case "ValidationError":
            return `Validation failed: ${error.field}`
          case "DbError":
            return `Database error: ${error.query}`
        }
      }

      expect(handleError(new NotFoundError({ id: "123" }))).toBe("Not found: 123")
      expect(handleError(new ValidationError({ field: "email" }))).toBe("Validation failed: email")
      expect(handleError(new DbError({ query: "SELECT *" }))).toBe("Database error: SELECT *")
    })

    it("should support instanceof narrowing", () => {
      class NotFoundError extends Data.TaggedError("NotFoundError")<{ id: string }> {}
      class ValidationError extends Data.TaggedError("ValidationError")<{ field: string }> {}

      type AppError = NotFoundError | ValidationError

      function handleError(error: AppError): string {
        if (error instanceof NotFoundError) {
          return `Not found: ${error.id}`
        }
        if (error instanceof ValidationError) {
          return `Validation failed: ${error.field}`
        }
        return "Unknown error"
      }

      expect(handleError(new NotFoundError({ id: "123" }))).toBe("Not found: 123")
      expect(handleError(new ValidationError({ field: "email" }))).toBe("Validation failed: email")
    })
  })

  describe("edge cases", () => {
    it("preserves opaque cause and reason values without structural handling", () => {
      class OpaqueError extends Data.TaggedError("OpaqueError")<{
        cause: unknown
        reason: unknown
      }> {}

      const cause = new Error("opaque cause")
      const reason = new Set(["opaque reason"])
      const error = new OpaqueError({ cause, reason })

      expect(error.cause).toBe(cause)
      expect(error.reason).toBe(reason)
      expect(Object.isFrozen(cause)).toBe(false)
      expect(Object.isFrozen(reason)).toBe(false)
    })

    it("should handle complex nested data", () => {
      class ComplexError extends Data.TaggedError("ComplexError")<{
        nested: { a: number; b: string }
        array: number[]
      }> {}

      const error = new ComplexError({
        nested: { a: 1, b: "test" },
        array: [1, 2, 3],
      })

      expect(error._tag).toBe("ComplexError")
      expect(error.nested).toEqual({ a: 1, b: "test" })
      expect(error.array).toEqual([1, 2, 3])
    })

    it("should handle optional data fields", () => {
      class ConfigError extends Data.TaggedError("ConfigError")<{
        message: string
        details?: string
      }> {}

      const errorWithDetails = new ConfigError({
        message: "Config failed",
        details: "Missing key",
      })
      const errorWithoutDetails = new ConfigError({ message: "Config failed" })

      expect(errorWithDetails.details).toBe("Missing key")
      expect(errorWithoutDetails.details).toBeUndefined()
    })
  })
})
