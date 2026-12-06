import { describe, it, expect, vi, expectTypeOf } from "vitest"

import { Data } from "../../data/index.ts"
import type { Exit as ExitType } from "../../exit/exit.ts"
import { Exit } from "../../exit/index.ts"
import { pipe } from "../../functions/index.ts"
import { Layer } from "../../layer/index.ts"
import { Option } from "../../option/index.ts"
import { Provide } from "../../provide/index.ts"
import { Result } from "../../result/index.ts"
import type { Result as ResultType } from "../../result/result.types.ts"
import { Service } from "../../service/index.ts"
import type { ErrorOf } from "../fx.types.ts"
import { Fx } from "../index.ts"

type ConfigService = {
  readonly dbUrl: string
  readonly logLevel: "debug" | "info" | "error"
}

const Config = Service.tag<ConfigService>()("Config")

type LoggerService = {
  readonly info: (msg: string) => void
  readonly error: (msg: string) => void
  readonly debug: (msg: string) => void
}

const Logger = Service.tag<LoggerService>()("Logger")

type DatabaseService = {
  readonly query: <T>(sql: string) => ResultType<T[], DatabaseError>
  readonly execute: (sql: string) => ResultType<void, DatabaseError>
}

// Database service - used in type examples
const _Database = Service.tag<DatabaseService>()("Database")
void _Database

class DatabaseError extends Data.TaggedError("DatabaseError")<{ message: string }> {}
class NotFoundError extends Data.TaggedError("NotFoundError")<{ resourceId: string }> {}

const ConfigLive = Layer.ok(Config, {
  dbUrl: "postgres://localhost:5432/test",
  logLevel: "info" as const,
})

describe("Fx.gen", () => {
  it("should create a computation without services", () => {
    const computation = Fx.gen(function* () {
      const a = yield* Result.ok(10)
      const b = yield* Result.ok(20)
      return a + b
    })

    // Type-level verification: R should be inferred as never when no services used
    expectTypeOf(computation).toMatchTypeOf<Fx.Fx<number>>()

    const exit = Fx.runSync(computation)
    expect(exit).toEqual(Exit.ok(30))
  })

  it("should infer R as never when only Results are used", () => {
    const computation = Fx.gen(function* () {
      const value = yield* Result.ok(5)
      if (value < 10) {
        return yield* Result.err("too small" as const)
      }
      return value
    })

    // Type-level verification: R = never, E = "too small"
    expectTypeOf(computation).toMatchTypeOf<Fx.Fx<number, "too small">>()
  })

  it("should infer R correctly when services are used", () => {
    const computation = Fx.gen(function* () {
      const config = yield* Config
      return config.dbUrl
    })

    // Type-level verification: R is the nominal Config identity.
    expectTypeOf(computation).toMatchTypeOf<Fx.Fx<string, never, "Config">>()
  })

  it("should short-circuit on error", () => {
    const computation = Fx.gen(function* () {
      yield* Result.ok(10)
      return yield* Result.err("error" as const)
    })

    const exit = Fx.runSync(computation)
    expect(exit).toEqual(Exit.err("error"))
  })

  it("should work with tagged errors", () => {
    const computation = Fx.gen(function* () {
      const value = yield* Result.ok(5)
      if (value < 10) {
        yield* new NotFoundError({ resourceId: "test-id" })
      }
      return value
    })

    const exit = Fx.runSync(computation)
    if (!Exit.isErr(exit)) throw new Error(`expected Err, got ${exit._tag}`)
    expect(exit.error).toBeInstanceOf(NotFoundError)
    expect((exit.error as NotFoundError).resourceId).toBe("test-id")
  })

  it("should compose a Promise-backed computation", async () => {
    const computation = Fx.gen(function* () {
      const a = yield* Result.ok(10)
      yield* Fx.promise(() => Promise.resolve()) // Simulate async work
      const b = yield* Result.ok(20)
      return a + b
    })

    const exit = await Fx.runPromise(computation)
    expect(exit).toEqual(Exit.ok(30))
  })
})

describe("Fx.gen with dependencies", () => {
  it("should work with single service dependency using pipe", () => {
    // Create computation that requires Config service
    const getDbUrl = Fx.gen(function* () {
      const config = yield* Config
      return config.dbUrl
    })

    // Provide the dependency and run - no cast needed anymore
    const provided = pipe(getDbUrl, Provide.layers(ConfigLive))
    // Type should be Fx - verify at runtime that it's sync
    const exit = Fx.runSync(provided)

    expect(exit).toEqual(Exit.ok("postgres://localhost:5432/test"))
  })

  it("should work with multiple service dependencies using pipe", () => {
    const LoggerLive = Layer.ok(Logger, {
      info: vi.fn<LoggerService["info"]>(),
      error: vi.fn<LoggerService["error"]>(),
      debug: vi.fn<LoggerService["debug"]>(),
    })

    // Create computation that requires both Config and Logger
    const workflow = Fx.gen(function* () {
      const config = yield* Config
      const logger = yield* Logger
      logger.info(`Connected to ${config.dbUrl}`)
      return `logged: ${config.dbUrl}`
    })

    // Provide both dependencies - no cast needed anymore
    const AppLayer = Layer.merge(ConfigLive, LoggerLive)
    const provided = pipe(workflow, Provide.layers(AppLayer))
    // Type should be Fx - verify at runtime that it's sync
    const exit = Fx.runSync(provided)

    expect(exit).toEqual(Exit.ok("logged: postgres://localhost:5432/test"))
  })

  it("should work with dependent layers (Logger depends on Config)", () => {
    const logs: string[] = []

    // Logger depends on Config
    const LoggerLive = Layer.fx(
      Logger,
      Fx.gen(function* () {
        const config = yield* Config
        return {
          info: (msg: string) => logs.push(`[INFO:${config.logLevel}] ${msg}`),
          error: (msg: string) => logs.push(`[ERROR] ${msg}`),
          debug: (msg: string) => logs.push(`[DEBUG] ${msg}`),
        }
      }),
    )

    const AppLayer = Layer.merge(LoggerLive, ConfigLive)

    const workflow = Fx.gen(function* () {
      const logger = yield* Logger
      logger.info("Hello!")
      return "done"
    })

    const provided = pipe(workflow, Provide.layers(AppLayer))
    // Type should be Fx - verify at runtime that it's sync
    const exit = Fx.runSync(provided)

    expect(exit).toEqual(Exit.ok("done"))
    expect(logs).toContain("[INFO:info] Hello!")
  })

  it("should work with Promise-backed workflows and dependencies using pipe", async () => {
    const workflow = Fx.gen(function* () {
      const config = yield* Config
      yield* Fx.promise(() => Promise.resolve()) // Simulate async work
      return `async: ${config.dbUrl}`
    })

    const provided = pipe(workflow, Provide.layers(ConfigLive))
    const exit = await Fx.runPromise(provided)

    expect(exit).toEqual(Exit.ok("async: postgres://localhost:5432/test"))
  })

  it("should combine Result errors with service dependencies", () => {
    class ValidationError extends Data.TaggedError("ValidationError")<{ field: string }> {}

    const workflow = Fx.gen(function* () {
      const config = yield* Config
      if (config.logLevel === "info") {
        return yield* Result.err(new ValidationError({ field: "logLevel" }))
      }
      return config.dbUrl
    })

    const provided = pipe(workflow, Provide.layers(ConfigLive))
    // Type should be Fx - verify at runtime that it's sync
    const exit = Fx.runSync(provided)

    expect(exit).toMatchObject({ _tag: "Err", error: expect.any(ValidationError) })
  })
})

describe("Type Safety", () => {
  it("Fx.gen should track service requirements in types", () => {
    const workflow = Fx.gen(function* () {
      const config = yield* Config
      return config.dbUrl
    })

    const provided = pipe(workflow, Provide.layers(ConfigLive))
    // Fx with Fx.runSync() returns Exit directly
    const exit = Fx.runSync(provided)
    expect(exit._tag).toBe("Ok")
  })

  it("Fx.gen should track error types", () => {
    const workflow = Fx.gen(function* () {
      const value = yield* Result.ok(5)
      if (value < 10) {
        return yield* Result.err("too small" as const)
      }
      return value
    })

    const exit = Fx.runSync(workflow)

    expect(exit).toEqual(Exit.err("too small"))
  })
})

describe("Layer Fx Type Tracking", () => {
  it("Layer.ok produces one public Fx type", () => {
    const layer = Layer.ok(Config, {
      dbUrl: "test",
      logLevel: "info" as const,
    })
    const workflow = Fx.gen(function* () {
      return yield* Config
    })
    expectTypeOf(Provide.layers(layer)(workflow)).toMatchTypeOf<Fx.Fx<ConfigService>>()
  })

  it("merges value-backed layers", () => {
    const ConfigLayer = Layer.ok(Config, {
      dbUrl: "test",
      logLevel: "info" as const,
    })
    const LoggerLayer = Layer.ok(Logger, {
      info: () => {},
      error: () => {},
      debug: () => {},
    })

    const merged = Layer.merge(ConfigLayer, LoggerLayer)
    const workflow = Fx.gen(function* () {
      return [yield* Config, yield* Logger] as const
    })
    expectTypeOf(Provide.layers(merged)(workflow)).toMatchTypeOf<Fx.Fx<readonly [ConfigService, LoggerService]>>()
  })

  it("provides a value-backed layer without changing the Fx type", () => {
    const workflow = Fx.gen(function* () {
      const config = yield* Config
      return config.dbUrl
    })

    const provided = pipe(workflow, Provide.layers(ConfigLive))

    const _fxCheck: Fx.Fx<string> = provided
    void _fxCheck

    const exit = Fx.runSync(provided)

    const _exitCheck: ExitType<string, never> = exit
    void _exitCheck

    if (!Exit.isOk(exit)) throw new Error(`expected Ok, got ${exit._tag}`)
    const _valueCheck: string = exit.value
    void _valueCheck
    expect(exit.value).toBe("postgres://localhost:5432/test")
  })

  it("provides a Promise-backed layer as the same Fx type", async () => {
    // Create a layer whose construction suspends on Promise work.
    const PromiseConfigLayer = Layer.fx(
      Config,
      Fx.gen(function* () {
        yield* Fx.promise(() => Promise.resolve())
        return {
          dbUrl: "async-test",
          logLevel: "info" as const,
        }
      }),
    )

    const workflow = Fx.gen(function* () {
      const config = yield* Config
      return config.dbUrl
    })

    const provided = pipe(workflow, Provide.layers(PromiseConfigLayer))

    const exit = await Fx.runPromise(provided)
    expect(exit).toEqual(Exit.ok("async-test"))
  })
})

// ============================================================================
// Option in Fx.gen() Tests
// ============================================================================

describe("Option in Fx.gen", () => {
  it("should return value for Some", () => {
    const fx = Fx.gen(function* () {
      const a = yield* Option.some(10)
      const b = yield* Option.some(20)
      return a + b
    })
    const exit = Fx.runSync(fx)
    expect(exit).toEqual(Exit.ok(30))
  })

  it("should short-circuit on None with Option.NoSuchElementError", () => {
    const fx = Fx.gen(function* () {
      const a = yield* Option.some(10)
      const b = yield* Option.none<number>()
      return a + b // Never reached
    })
    const exit = Fx.runSync(fx)
    expect(exit).toMatchObject({ _tag: "Err", error: expect.any(Option.NoSuchElementError) })
  })

  it("should infer Option.NoSuchElementError in error type", () => {
    const fx = Fx.gen(function* () {
      const value = yield* Option.some(42)
      return value
    })
    // Type: Fx.Fx<number, Option.NoSuchElementError, never>
    type E = ErrorOf<typeof fx>
    expectTypeOf<E>().toEqualTypeOf<Option.NoSuchElementError>()
  })

  it("should work with Option around suspended Fx work", async () => {
    const fx = Fx.gen(function* () {
      const a = yield* Option.some(10)
      yield* Fx.promise(() => Promise.resolve())
      const b = yield* Option.some(20)
      return a + b
    })
    const exit = await Fx.runPromise(fx)
    expect(exit).toEqual(Exit.ok(30))
  })

  it("should short-circuit a suspended computation on None", async () => {
    const fx = Fx.gen(function* () {
      yield* Option.some(10)
      yield* Fx.promise(() => Promise.resolve())
      yield* Option.none<number>()
      return "never reached"
    })
    const exit = await Fx.runPromise(fx)
    expect(exit).toMatchObject({ _tag: "Err", error: expect.any(Option.NoSuchElementError) })
  })
})

// ============================================================================
// Mixed Option and Result in Fx.gen() Tests
// ============================================================================

describe("Mixed Option and Result in Fx.gen", () => {
  it("should combine Option and Result", () => {
    const fx = Fx.gen(function* () {
      const opt = yield* Option.some(10) // May fail with Option.NoSuchElementError
      const res = yield* Result.ok(50) // May fail with E
      return opt + res
    })
    // Type should include Option.NoSuchElementError from Option
    type E = ErrorOf<typeof fx>
    expectTypeOf<E>().toEqualTypeOf<Option.NoSuchElementError>()

    const exit = Fx.runSync(fx)
    expect(exit).toEqual(Exit.ok(60))
  })

  it("should short-circuit on Option.none() after Result.ok() continues", () => {
    const sideEffects: string[] = []

    const fx = Fx.gen(function* () {
      sideEffects.push("start")
      const a = yield* Result.ok(10) // Continues - success value
      sideEffects.push("after result ok")
      const b = yield* Option.none<number>() // Short-circuits here
      sideEffects.push("after option none") // Never reached
      return a + b
    })

    const exit = Fx.runSync(fx)
    expect(exit._tag).toBe("Err")
    expect(sideEffects).toEqual(["start", "after result ok"])
  })

  it("should short-circuit on Result.err() after Option.some() continues", () => {
    const sideEffects: string[] = []

    const fx = Fx.gen(function* () {
      sideEffects.push("start")
      const a = yield* Option.some(10) // Continues - present value
      sideEffects.push("after option some")
      yield* Result.err("validation failed" as const) // Short-circuits here
      sideEffects.push("after result err") // Never reached
      return a
    })

    const exit = Fx.runSync(fx)
    expect(exit).toEqual(Exit.err("validation failed"))
    expect(sideEffects).toEqual(["start", "after option some"])
  })

  it("should infer combined error types from Option and Result", () => {
    class CustomError extends Data.TaggedError("CustomError")<{ message: string }> {}

    // Helper function that returns a properly typed Result
    const getNumber = (n: number): ResultType<number, CustomError> =>
      n > 0 ? Result.ok(n) : Result.err(new CustomError({ message: "negative" }))

    const fx = Fx.gen(function* () {
      const opt = yield* Option.some(10) // Option.NoSuchElementError
      const res = yield* getNumber(20) // CustomError
      return opt + res
    })

    // Error type should be Option.NoSuchElementError | CustomError
    type E = ErrorOf<typeof fx>
    expectTypeOf<E>().toEqualTypeOf<Option.NoSuchElementError | CustomError>()
  })

  it("should work with services, Option, and Result combined", () => {
    const fx = Fx.gen(function* () {
      const config = yield* Config // Requires ConfigService
      const opt = yield* Option.some(10)
      const res = yield* Result.ok(config.dbUrl)
      return `cached: ${opt} - ${res}`
    })

    const provided = pipe(fx, Provide.layers(ConfigLive))
    const exit = Fx.runSync(provided)

    expect(exit).toEqual(Exit.ok("cached: 10 - postgres://localhost:5432/test"))
  })

  it("should work in async context with Option and Result", async () => {
    const fx = Fx.gen(function* () {
      const opt = yield* Option.some(10)
      yield* Fx.promise(() => Promise.resolve())
      const res = yield* Result.ok(50)
      return opt + res
    })

    const exit = await Fx.runPromise(fx)
    expect(exit).toEqual(Exit.ok(60))
  })
})

// ============================================================================
// Nested Fx.gen Patterns Tests
// ============================================================================

describe("Nested Fx.gen patterns", () => {
  describe("Fx.gen containing Fx.gen", () => {
    it("yields from a nested Fx.gen", () => {
      const innerFx = Fx.gen(function* () {
        const a = yield* Result.ok(5)
        const b = yield* Result.ok(10)
        return a + b
      })

      const outerFx = Fx.gen(function* () {
        const innerResult = yield* innerFx
        return innerResult * 3
      })

      const exit = Fx.runSync(outerFx)
      expect(exit).toEqual(Exit.ok(45))
    })

    it("propagates suspension out of a nested Fx.gen", async () => {
      const innerFx = Fx.gen(function* () {
        const a = yield* Result.ok(5)
        yield* Fx.promise(() => Promise.resolve())
        const b = yield* Result.ok(10)
        return a + b
      })

      const outerFx = Fx.gen(function* () {
        const innerResult = yield* innerFx
        return innerResult * 3
      })

      const exit = await Fx.runPromise(outerFx)
      expect(exit).toEqual(Exit.ok(45))
    })

    it("should handle 3+ levels of nested Fx.gen", () => {
      const level3 = Fx.gen(function* () {
        return yield* Result.ok(5)
      })

      const level2 = Fx.gen(function* () {
        const value = yield* level3
        return value * 2
      })

      const level1 = Fx.gen(function* () {
        const value = yield* level2
        return value + 10
      })

      const exit = Fx.runSync(level1)
      expect(exit).toEqual(Exit.ok(20)) // (5 * 2) + 10 = 20
    })

    it("should short-circuit when inner Fx.gen returns error", () => {
      const sideEffects: string[] = []

      const innerFx = Fx.gen(function* () {
        sideEffects.push("inner-start")
        yield* Result.ok(10)
        sideEffects.push("inner-before-error")
        return yield* Result.err(new DatabaseError({ message: "connection failed" }))
      })

      const outerFx = Fx.gen(function* () {
        sideEffects.push("outer-start")
        const innerResult = yield* innerFx
        sideEffects.push("outer-after-inner") // Never reached
        return innerResult * 2
      })

      const exit = Fx.runSync(outerFx)

      if (!Exit.isErr(exit)) throw new Error(`expected Err, got ${exit._tag}`)
      expect(exit.error).toBeInstanceOf(DatabaseError)
      expect((exit.error as DatabaseError).message).toBe("connection failed")
      expect(sideEffects).toEqual(["outer-start", "inner-start", "inner-before-error"])
    })

    it("should propagate service requirements from inner to outer Fx.gen", () => {
      const innerFx = Fx.gen(function* () {
        const config = yield* Config
        return config.dbUrl
      })

      const outerFx = Fx.gen(function* () {
        const url = yield* innerFx
        return `outer: ${url}`
      })

      // outerFx should require ConfigService
      const provided = pipe(outerFx, Provide.layers(ConfigLive))
      const exit = Fx.runSync(provided)

      expect(exit).toEqual(Exit.ok("outer: postgres://localhost:5432/test"))
    })
  })
})

// ============================================================================
// Exit - Defect Handling Tests (replaces FxDefect tests)
// ============================================================================

describe("Exit - defect handling", () => {
  describe("Fx execution with thrown errors", () => {
    it("should catch thrown Error and return Defect", () => {
      const fx = Fx.sync(() => {
        throw new Error("unexpected boom")
      })

      const exit = Fx.runSync(fx)
      if (!Exit.isDefect(exit)) throw new Error(`expected Defect, got ${exit._tag}`)
      expect(exit.defect).toBeInstanceOf(Error)
      expect((exit.defect as Error).message).toBe("unexpected boom")
    })

    it("should catch thrown non-Error value and return Defect", () => {
      const fx = Fx.sync(() => {
        // oxlint-disable-next-line no-throw-literal
        throw "string error"
      })

      const exit = Fx.runSync(fx)
      expect(exit).toEqual(Exit.defect("string error"))
    })

    it("should not wrap tracked errors in Defect", () => {
      const fx = Fx.gen(function* () {
        return yield* Result.err<DatabaseError | NotFoundError>(new DatabaseError({ message: "test" }))
      })

      const exit = Fx.runSync(fx)

      expect(exit).toMatchObject({ _tag: "Err", error: expect.any(DatabaseError) })
    })

    it("should not affect successful computations", () => {
      const fx = Fx.gen(function* () {
        const a = yield* Result.ok(10)
        const b = yield* Result.ok(20)
        return a + b
      })

      const exit = Fx.runSync(fx)

      expect(exit).toEqual(Exit.ok(30))
    })

    it("should catch thrown Error after suspended work", async () => {
      const fx = Fx.gen(function* () {
        yield* Fx.promise(() => Promise.resolve())
        throw new Error("async boom")
      })

      const exit = await Fx.runPromise(fx)
      if (!Exit.isDefect(exit)) throw new Error(`expected Defect, got ${exit._tag}`)
      expect(exit.defect).toBeInstanceOf(Error)
      expect((exit.defect as Error).message).toBe("async boom")
    })

    it("should catch thrown non-Error after suspended work", async () => {
      const fx = Fx.gen(function* () {
        yield* Fx.promise(() => Promise.resolve())
        // oxlint-disable-next-line no-throw-literal
        throw 42
      })

      const exit = await Fx.runPromise(fx)
      expect(exit).toEqual(Exit.defect(42))
    })
  })

  describe("Exit guards", () => {
    it("should identify Ok exits", () => {
      const exit = Exit.ok("hello")
      expect(Exit.isOk(exit)).toBe(true)
      expect(Exit.isErr(exit)).toBe(false)
      expect(Exit.isDefect(exit)).toBe(false)
    })

    it("should identify Err exits", () => {
      const exit = Exit.err("error")
      expect(Exit.isOk(exit)).toBe(false)
      expect(Exit.isErr(exit)).toBe(true)
      expect(Exit.isDefect(exit)).toBe(false)
    })

    it("should identify Defect exits", () => {
      const exit = Exit.defect(new Error("boom"))
      expect(Exit.isOk(exit)).toBe(false)
      expect(Exit.isErr(exit)).toBe(false)
      expect(Exit.isDefect(exit)).toBe(true)
    })
  })

  describe("Exit.match", () => {
    it("should match Ok", () => {
      const exit = Exit.ok(42)
      const result = Exit.match(exit, {
        Ok: (value) => `value: ${value}`,
        Err: (error) => `error: ${error}`,
        Defect: (defect) => `defect: ${defect}`,
        Interrupted: (fiberId) => `interrupted: ${fiberId}`,
      })
      expect(result).toBe("value: 42")
    })

    it("should match Err", () => {
      const exit = Exit.err("oops")
      const result = Exit.match(exit, {
        Ok: (value) => `value: ${value}`,
        Err: (error) => `error: ${error}`,
        Defect: (defect) => `defect: ${defect}`,
        Interrupted: (fiberId) => `interrupted: ${fiberId}`,
      })
      expect(result).toBe("error: oops")
    })

    it("should match Defect", () => {
      const exit = Exit.defect("boom")
      const result = Exit.match(exit, {
        Ok: (value) => `value: ${value}`,
        Err: (error) => `error: ${error}`,
        Defect: (defect) => `defect: ${defect}`,
        Interrupted: (fiberId) => `interrupted: ${fiberId}`,
      })
      expect(result).toBe("defect: boom")
    })

    it("should work in data-last (pipe) style", () => {
      const exit: ExitType<number, string> = Exit.ok(42)
      const result = pipe(
        exit,
        Exit.match({
          Ok: (value) => `value: ${value}`,
          Err: (error) => `error: ${error}`,
          Defect: (defect) => `defect: ${defect}`,
          Interrupted: (fiberId) => `interrupted: ${fiberId}`,
        }),
      )
      expect(result).toBe("value: 42")
    })
  })

  describe("Exit.getOrThrow", () => {
    it("should return value for Ok", () => {
      const exit = Exit.ok(42)
      expect(Exit.getOrThrow(exit)).toBe(42)
    })

    it("should throw error for Err", () => {
      const exit = Exit.err("oops")
      expect(() => Exit.getOrThrow(exit)).toThrow("oops")
    })

    it("should throw defect for Defect", () => {
      const exit = Exit.defect(new Error("boom"))
      expect(() => Exit.getOrThrow(exit)).toThrow("boom")
    })
  })

  describe("Exit constructors", () => {
    it("should create Ok with correct structure", () => {
      const exit = Exit.ok(42)
      expect(exit).toEqual({ _tag: "Ok", value: 42 })
    })

    it("should create Err with correct structure", () => {
      const exit = Exit.err("error")
      expect(exit).toEqual({ _tag: "Err", error: "error" })
    })

    it("should create Defect with correct structure", () => {
      const original = new Error("original")
      const exit = Exit.defect(original)
      expect(exit._tag).toBe("Defect")
      expect(exit.defect).toBe(original)
    })

    it("should create Defect with non-Error values", () => {
      const exit = Exit.defect("just a string")
      expect(exit).toEqual({ _tag: "Defect", defect: "just a string" })
    })

    it("should create Defect with object values", () => {
      const exit = Exit.defect({ custom: "error" })
      expect(exit).toEqual({ _tag: "Defect", defect: { custom: "error" } })
    })
  })
})

// ============================================================================
// Data.match on Exit Tests
// ============================================================================

describe("Data.match on Exit", () => {
  describe("Exit matching", () => {
    it("should match Ok variant", () => {
      const exit = Fx.runSync(
        Fx.gen(function* () {
          return yield* Result.ok(42)
        }),
      )
      const result = Data.match(exit, {
        Ok: (ok) => ok.value,
        Err: () => -1,
        Defect: () => -1,
        Interrupted: () => -1,
      })
      expect(result).toBe(42)
    })

    it("should match Err variant", () => {
      const exit = Fx.runSync(
        Fx.gen(function* () {
          return yield* Result.err("oops")
        }),
      )
      const result = Data.match(exit, {
        Ok: (ok) => String(ok.value),
        Err: (err) => err.error,
        Defect: () => "defect",
        Interrupted: () => "interrupted",
      })
      expect(result).toBe("oops")
    })

    it("should match Defect variant", () => {
      const exit = Fx.runSync(
        // oxlint-disable-next-line require-yield -- Exercises defect capture for a generator that throws before yielding.
        Fx.gen(function* () {
          throw new Error("boom")
        }),
      )
      const result = Data.match(exit, {
        Ok: () => "ok",
        Err: () => "err",
        Defect: (d) => (d.defect as Error).message,
        Interrupted: () => "interrupted",
      })
      expect(result).toBe("boom")
    })

    it("should work in data-last (pipe) style", () => {
      const exit = Fx.runSync(
        Fx.gen(function* () {
          return yield* Result.ok(42)
        }),
      )
      const result = pipe(
        exit,
        Data.match({
          Ok: (ok) => `value: ${ok.value}`,
          Err: (err) => `error: ${err.error}`,
          Defect: (d) => `defect: ${d.defect}`,
          Interrupted: (interrupted) => `interrupted: ${interrupted.fiberId}`,
        }),
      )
      expect(result).toBe("value: 42")
    })
  })

  describe("tagged error matching", () => {
    it("should match tagged error variants", () => {
      // Use `as` to widen — prevents TS control flow narrowing to just DatabaseError
      const error = new DatabaseError({ message: "connection lost" }) as DatabaseError | NotFoundError
      const result = Data.match(error, {
        DatabaseError: (e) => `db: ${e.message}`,
        NotFoundError: (e) => `not found: ${e.resourceId}`,
      })
      expect(result).toBe("db: connection lost")
    })

    it("should match the other variant", () => {
      const error = new NotFoundError({ resourceId: "user-123" }) as DatabaseError | NotFoundError
      const result = Data.match(error, {
        DatabaseError: (e) => `db: ${e.message}`,
        NotFoundError: (e) => `not found: ${e.resourceId}`,
      })
      expect(result).toBe("not found: user-123")
    })

    it("should work in data-last (pipe) style", () => {
      const error = new DatabaseError({ message: "timeout" }) as DatabaseError | NotFoundError
      const result = pipe(
        error,
        Data.match({
          DatabaseError: (e) => `db: ${e.message}`,
          NotFoundError: (e) => `not found: ${e.resourceId}`,
        }),
      )
      expect(result).toBe("db: timeout")
    })
  })

  describe("nested matching (Exit + tagged errors)", () => {
    it("should match Exit then nested tagged errors", () => {
      const fx = Fx.gen(function* () {
        return yield* Result.err<DatabaseError | NotFoundError>(new DatabaseError({ message: "connection lost" }))
      })

      const exit = Fx.runSync(fx)

      const result = Data.match(exit, {
        Ok: (ok) => `ok: ${ok.value}`,
        Err: (err) =>
          Data.match(err.error, {
            DatabaseError: (e) => `db: ${e.message}`,
            NotFoundError: (e) => `not found: ${e.resourceId}`,
          }),
        Defect: (d) => `defect: ${d.defect}`,
        Interrupted: (interrupted) => `interrupted: ${interrupted.fiberId}`,
      })

      expect(result).toBe("db: connection lost")
    })

    it("should handle Ok path in nested match", () => {
      const fx = Fx.gen(function* () {
        const a = yield* Result.ok(10)
        const b = yield* Result.ok(20)
        return a + b
      })

      const exit = Fx.runSync(fx)

      const result = Data.match(exit, {
        Ok: (ok) => `sum: ${ok.value}`,
        Err: () => "error",
        Defect: () => "defect",
        Interrupted: () => "interrupted",
      })

      expect(result).toBe("sum: 30")
    })
  })

  describe("handler receives narrowed variant", () => {
    it("should give Ok handler the full Ok variant", () => {
      const exit = Fx.runSync(
        Fx.gen(function* () {
          return yield* Result.ok({ name: "Alice" })
        }),
      )
      Data.match(exit, {
        Ok: (ok) => {
          expect(ok._tag).toBe("Ok")
          expect(ok.value).toEqual({ name: "Alice" })
          return ok.value.name
        },
        Err: () => "err",
        Defect: () => "defect",
        Interrupted: () => "interrupted",
      })
    })

    it("should give Err handler the full Err variant", () => {
      const exit = Fx.runSync(
        Fx.gen(function* () {
          return yield* Result.err("fail")
        }),
      )
      Data.match(exit, {
        Ok: () => "ok",
        Err: (err) => {
          expect(err._tag).toBe("Err")
          expect(err.error).toBe("fail")
          return err.error
        },
        Defect: () => "defect",
        Interrupted: () => "interrupted",
      })
    })

    it("should give tagged error handler access to all fields", () => {
      const error = new NotFoundError({ resourceId: "item-42" }) as DatabaseError | NotFoundError
      Data.match(error, {
        DatabaseError: (e) => {
          expect(e._tag).toBe("DatabaseError")
          return e.message
        },
        NotFoundError: (e) => {
          expect(e._tag).toBe("NotFoundError")
          expect(e.resourceId).toBe("item-42")
          return e.resourceId
        },
      })
    })
  })

  describe("type inference", () => {
    it("should narrow tagged error variants in handlers", () => {
      const error = new DatabaseError({ message: "test" }) as DatabaseError | NotFoundError
      Data.match(error, {
        DatabaseError: (e) => {
          expectTypeOf(e).toMatchTypeOf<DatabaseError>()
          return e
        },
        NotFoundError: (e) => {
          expectTypeOf(e).toMatchTypeOf<NotFoundError>()
          return e
        },
      })
    })

    it("should infer Ok variant value type", () => {
      const fx = Fx.gen(function* () {
        return yield* Result.ok(42)
      })
      const exit = Fx.runSync(fx)
      Data.match(exit, {
        Ok: (ok) => {
          expectTypeOf(ok.value).toEqualTypeOf<number>()
          return ok.value
        },
        Err: () => 0,
        Defect: () => 0,
        Interrupted: () => 0,
      })
    })
  })
})

// ============================================================================
// Fx.gen with parameters Tests
// ============================================================================

describe("Fx.gen with parameters", () => {
  it("should create a sync parameterized computation", () => {
    const workflow = Fx.gen(function* ({ userId }: { userId: string }) {
      const value = yield* Result.ok(`user-${userId}`)
      return value
    })

    // workflow should be a function, not a Fx
    expect(typeof workflow).toBe("function")

    // Calling it returns a Fx
    const fx = workflow({ userId: "123" })

    const exit = Fx.runSync(fx)
    expect(exit).toEqual(Exit.ok("user-123"))
  })

  it("should create an async parameterized computation", async () => {
    const workflow = Fx.gen(function* ({ userId }: { userId: string }) {
      yield* Fx.promise(() => Promise.resolve())
      const value = yield* Result.ok(`async-user-${userId}`)
      return value
    })

    expect(typeof workflow).toBe("function")

    const fx = workflow({ userId: "456" })

    const exit = await Fx.runPromise(fx)
    expect(exit).toEqual(Exit.ok("async-user-456"))
  })

  it("should work with params and service dependencies", () => {
    const workflow = Fx.gen(function* ({ userId }: { userId: string }) {
      const config = yield* Config
      return `${config.dbUrl}/users/${userId}`
    })

    const fx = workflow({ userId: "789" })
    const provided = pipe(fx, Provide.layers(ConfigLive))
    const exit = Fx.runSync(provided)

    expect(exit).toEqual(Exit.ok("postgres://localhost:5432/test/users/789"))
  })

  it("should propagate errors from parameterized generators", () => {
    const workflow = Fx.gen(function* ({ shouldFail }: { shouldFail: boolean }) {
      if (shouldFail) {
        return yield* Result.err(new NotFoundError({ resourceId: "param-resource" }))
      }
      return yield* Result.ok("success")
    })

    const failExit = Fx.runSync(workflow({ shouldFail: true }))
    expect(failExit).toMatchObject({ _tag: "Err", error: expect.any(NotFoundError) })

    const successExit = Fx.runSync(workflow({ shouldFail: false }))
    expect(successExit).toEqual(Exit.ok("success"))
  })

  it("should allow parameterized Fx to be yielded inside another Fx.gen", () => {
    const getUser = Fx.gen(function* ({ id }: { id: string }) {
      return yield* Result.ok(`user-${id}`)
    })

    const outerFx = Fx.gen(function* () {
      const user1 = yield* getUser({ id: "1" })
      const user2 = yield* getUser({ id: "2" })
      return `${user1}, ${user2}`
    })

    const exit = Fx.runSync(outerFx)
    expect(exit).toEqual(Exit.ok("user-1, user-2"))
  })

  it("should support multiple parameters", () => {
    const add = Fx.gen(function* (a: number, b: number) {
      return yield* Result.ok(a + b)
    })

    const exit = Fx.runSync(add(10, 20))
    expect(exit).toEqual(Exit.ok(30))
  })

  it("should infer correct return types", () => {
    // Sync parameterized → returns function producing Fx
    const syncWorkflow = Fx.gen(function* ({ x }: { x: number }) {
      return yield* Result.ok(x * 2)
    })
    expectTypeOf(syncWorkflow).toBeFunction()
    expectTypeOf(syncWorkflow({ x: 1 })).toMatchTypeOf<Fx.Fx<number>>()

    // Async parameterized → returns function producing Fx
    const asyncWorkflow = Fx.gen(function* ({ x }: { x: number }) {
      yield* Fx.promise(() => Promise.resolve())
      return yield* Result.ok(x * 2)
    })
    expectTypeOf(asyncWorkflow).toBeFunction()
    expectTypeOf(asyncWorkflow({ x: 1 })).toMatchTypeOf<Fx.Fx<number>>()

    // Zero-arg → returns Fx directly (unchanged behavior)
    const zeroArg = Fx.gen(function* () {
      return yield* Result.ok(42)
    })
    expectTypeOf(zeroArg).toMatchTypeOf<Fx.Fx<number>>()
  })

  it("returns a factory for default, optional, and rest parameters", () => {
    const withDefault = Fx.gen(function* (limit = 10) {
      return yield* Result.ok(limit)
    })
    const withDefaultBeforeRequired = Fx.gen(function* (prefix = "item", id: number) {
      return yield* Result.ok(`${prefix}-${id}`)
    })
    const withOptional = Fx.gen(function* (limit?: number) {
      return yield* Result.ok(limit ?? 5)
    })
    const withRest = Fx.gen(function* (...ids: ReadonlyArray<string>) {
      return yield* Result.ok(ids.join(","))
    })
    const withDestructuredDefault = Fx.gen(function* ({ limit = 10 }: { readonly limit?: number } = {}) {
      return yield* Result.ok(limit)
    })
    const withNamedOperation = Fx.gen("items.list")(function* (limit = 10) {
      return yield* Result.ok(limit)
    })
    const withOperation = Fx.gen<[limit?: number]>({
      operation: "items.list",
      fields: (limit = 10) => ({ limit }),
    })(function* (limit = 10) {
      return yield* Result.ok(limit)
    })
    const zeroArgWithComment = Fx.gen(function* (/* no params */) {
      return yield* Result.ok(99)
    })

    expectTypeOf(withDefault).toEqualTypeOf<(limit?: number) => Fx.Fx<number>>()
    expectTypeOf(withDefaultBeforeRequired).toEqualTypeOf<(prefix: string | undefined, id: number) => Fx.Fx<string>>()
    expectTypeOf(withOptional).toEqualTypeOf<(limit?: number) => Fx.Fx<number>>()
    expectTypeOf(withRest).toEqualTypeOf<(...ids: ReadonlyArray<string>) => Fx.Fx<string>>()
    expectTypeOf(withDestructuredDefault).toEqualTypeOf<(options?: { readonly limit?: number }) => Fx.Fx<number>>()
    expectTypeOf(withNamedOperation).toEqualTypeOf<(limit?: number) => Fx.Fx<number>>()
    expectTypeOf(withOperation).toEqualTypeOf<(limit?: number) => Fx.Fx<number>>()
    expectTypeOf(zeroArgWithComment).toEqualTypeOf<Fx.Fx<number>>()

    expect(Fx.runSync(withDefault())).toEqual(Exit.ok(10))
    expect(Fx.runSync(withDefault(25))).toEqual(Exit.ok(25))
    expect(Fx.runSync(withDefaultBeforeRequired(undefined, 7))).toEqual(Exit.ok("item-7"))
    expect(Fx.runSync(withDefaultBeforeRequired("doc", 7))).toEqual(Exit.ok("doc-7"))
    expect(Fx.runSync(withOptional())).toEqual(Exit.ok(5))
    expect(Fx.runSync(withOptional(12))).toEqual(Exit.ok(12))
    expect(Fx.runSync(withRest())).toEqual(Exit.ok(""))
    expect(Fx.runSync(withRest("a", "b"))).toEqual(Exit.ok("a,b"))
    expect(Fx.runSync(withDestructuredDefault())).toEqual(Exit.ok(10))
    expect(Fx.runSync(withDestructuredDefault({ limit: 4 }))).toEqual(Exit.ok(4))
    expect(Fx.runSync(withNamedOperation())).toEqual(Exit.ok(10))
    expect(Fx.runSync(withNamedOperation(15))).toEqual(Exit.ok(15))
    expect(Fx.runSync(withOperation())).toEqual(Exit.ok(10))
    expect(Fx.runSync(withOperation(30))).toEqual(Exit.ok(30))
    expect(Fx.runSync(zeroArgWithComment)).toEqual(Exit.ok(99))
  })
})
