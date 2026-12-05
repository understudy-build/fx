import { describe, it, expect, expectTypeOf, vi } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fiber } from "../../fiber/index.ts"
import { pipe } from "../../functions/pipe.ts"
import { Fx } from "../../fx/index.ts"
import { Layer } from "../../layer/index.ts"
import { Log } from "../../log/index.ts"
import { Scope } from "../../scope/index.ts"
import { Service } from "../../service/index.ts"
import { Provide } from "../index.ts"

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

const ConfigLive = Layer.ok(Config, {
  dbUrl: "postgres://localhost:5432/test",
  logLevel: "info" as const,
})

describe("Provide", () => {
  it("should provide services to computation", () => {
    const workflow = Fx.gen(function* () {
      const config = yield* Config
      return config.dbUrl
    })

    const provided = pipe(workflow, Provide.layers(ConfigLive))
    const exit = Fx.runSync(provided)

    expect(exit).toEqual(Exit.ok("postgres://localhost:5432/test"))
  })

  it("makes layer services visible to nested runtime instructions", async () => {
    const readUrl = Fx.gen(function* () {
      const config = yield* Config
      return config.dbUrl
    })

    const program = Fx.gen(function* () {
      const captured = yield* Fx.exit(readUrl)
      const logged = yield* Log.withFields({ requestId: "req_1" })(readUrl)
      const fiber = yield* Fx.fork(readUrl)
      const forked = yield* Fiber.join(fiber)
      return { captured, logged, forked }
    })

    const exit = await Fx.runPromise(pipe(program, Provide.layers(ConfigLive)))

    expect(exit).toEqual({
      _tag: "Ok",
      value: {
        captured: { _tag: "Ok", value: "postgres://localhost:5432/test" },
        logged: "postgres://localhost:5432/test",
        forked: "postgres://localhost:5432/test",
      },
    })
  })

  it("should resolve dependencies between merged layers", () => {
    const info = vi.fn<(msg: string) => void>()
    const error = vi.fn<(msg: string) => void>()
    const debug = vi.fn<(msg: string) => void>()

    const LoggerLive = Layer.fx(
      Logger,
      Fx.gen(function* () {
        const config = yield* Config
        if (config.logLevel === "debug") {
          debug("logger-created")
        }
        return { info, error, debug }
      }),
    )

    const workflow = Fx.gen(function* () {
      const config = yield* Config
      const logger = yield* Logger
      logger.info(config.dbUrl)
      return config.dbUrl
    })

    const provided = pipe(workflow, Provide.layers(Layer.merge(LoggerLive, ConfigLive)))
    const exit = Fx.runSync(provided)

    expect(exit).toEqual(Exit.ok("postgres://localhost:5432/test"))
    expect(info).toHaveBeenCalledWith("postgres://localhost:5432/test")
  })

  it("builds a layer from inputs an outer provider supplies", () => {
    const Port = Service.tag<number>()("Port")
    const ConfigFromPort = Layer.fx(
      Config,
      Fx.gen(function* () {
        const port = yield* Port
        return { dbUrl: `postgres://localhost:${port}/test`, logLevel: "info" as const }
      }),
    )
    const workflow = Fx.gen(function* () {
      const config = yield* Config
      return config.dbUrl
    })

    const partial = pipe(workflow, Provide.layers(ConfigFromPort))
    const provided = pipe(partial, Provide.service(Port, 5432))

    expectTypeOf(partial).toEqualTypeOf<Fx.Fx<string, never, "Port">>()
    expectTypeOf(provided).toEqualTypeOf<Fx.Fx<string>>()
    expect(Fx.runSync(provided)).toEqual(Exit.ok("postgres://localhost:5432/test"))
    expect(Fx.runSync(pipe(partial, Provide.layers(Layer.ok(Port, 6543))))).toEqual(
      Exit.ok("postgres://localhost:6543/test"),
    )
  })

  it("fails with a defect naming the missing service and the available ones", () => {
    const Port = Service.tag<number>()("Port")
    const workflow = Fx.gen(function* () {
      return yield* Port
    })
    const unprovided = pipe(workflow, Provide.layers(ConfigLive)) as unknown as Fx.Fx<number>

    const exit = Fx.runSync(unprovided)

    if (exit._tag !== "Defect") throw new Error(`expected Defect, got ${exit._tag}`)
    expect(exit.defect).toBeInstanceOf(Service.MissingServiceError)
    expect(exit.defect).toHaveProperty("message", 'Service "Port" not found. Available services: [Config].')
  })

  it("should work with Provide.service", () => {
    const configImpl: ConfigService = { dbUrl: "single-service", logLevel: "error" }

    const workflow = Fx.gen(function* () {
      const config = yield* Config
      return config.dbUrl
    })

    const provided = pipe(workflow, Provide.service(Config, configImpl))
    const exit = Fx.runSync(provided)

    expect(exit).toEqual(Exit.ok("single-service"))
  })

  it("reused provided scoped effect finalizes resources once per run (sync)", () => {
    const Resource = Service.tag<{ id: number }>()("Resource")

    let acquired = 0
    let finalized = 0

    const ResourceLive = Layer.fx(
      Resource,
      Fx.gen(function* () {
        acquired += 1
        const scope = yield* Scope.Tag
        yield* scope.addFinalizer(() =>
          // oxlint-disable-next-line require-yield
          Fx.gen(function* () {
            finalized += 1
          }),
        )
        return { id: acquired }
      }),
    )

    const workflow = Fx.gen(function* () {
      const resource = yield* Resource
      return resource.id
    })

    const provided = pipe(workflow, Provide.layers(ResourceLive))

    const first = Fx.runSync(provided)
    const second = Fx.runSync(provided)

    expect(first).toEqual(Exit.ok(1))

    expect(second).toEqual(Exit.ok(2))

    expect(acquired).toBe(2)
    expect(finalized).toBe(2)
  })

  it("reused provided scoped effect finalizes resources once per run (async)", async () => {
    const Resource = Service.tag<{ id: number }>()("AsyncResource")

    let acquired = 0
    let finalized = 0

    const ResourceLive = Layer.fx(
      Resource,
      Fx.gen(function* () {
        acquired += 1
        const scope = yield* Scope.Tag
        yield* scope.addFinalizer(() =>
          // oxlint-disable-next-line require-yield
          Fx.gen(function* () {
            finalized += 1
          }),
        )
        return { id: acquired }
      }),
    )

    const workflow = Fx.gen(function* () {
      const resource = yield* Resource
      yield* Fx.promise(() => Promise.resolve())
      return resource.id
    })

    const provided = pipe(workflow, Provide.layers(ResourceLive))

    const first = await Fx.runPromise(provided)
    const second = await Fx.runPromise(provided)

    expect(first).toEqual(Exit.ok(1))

    expect(second).toEqual(Exit.ok(2))

    expect(acquired).toBe(2)
    expect(finalized).toBe(2)
  })

  it("delivers Ok, Err, and Defect exits through scoped layer provision", () => {
    const Resource = Service.tag<{ readonly id: number }>()("ExitAwareResource")
    const observed: Exit.Exit<unknown, unknown>[] = []

    const ResourceLive = Layer.fx(
      Resource,
      Fx.gen(function* () {
        const scope = yield* Scope.Tag
        yield* scope.addFinalizer((exit) =>
          // oxlint-disable-next-line require-yield
          Fx.gen(function* () {
            observed.push(exit)
          }),
        )
        return { id: 1 }
      }),
    )

    const okExit = Fx.runSync(
      Provide.layers(ResourceLive)(
        Fx.gen(function* () {
          const resource = yield* Resource
          return resource.id
        }),
      ),
    )
    const typedError = { reason: "typed" }
    const errExit = Fx.runSync(
      Provide.layers(ResourceLive)(
        Fx.gen(function* () {
          yield* Resource
          return yield* Fx.err(typedError)
        }),
      ),
    )
    const defect = new Error("provided defect")
    const defectExit = Fx.runSync(
      Provide.layers(ResourceLive)(
        Fx.gen(function* () {
          yield* Resource
          throw defect
        }),
      ),
    )

    expect(okExit).toEqual(Exit.ok(1))
    expect(errExit).toEqual(Exit.err(typedError))
    expect(defectExit).toEqual(Exit.defect(defect))
    expect(observed).toHaveLength(3)
    const [observedOk, observedErr, observedDefect] = observed
    expect(observedOk).toEqual(okExit)
    if (observedErr?._tag !== "Err") throw new Error(`expected Err, got ${observedErr?._tag}`)
    expect(observedErr.error).toBe(typedError)
    if (observedDefect?._tag !== "Defect") throw new Error(`expected Defect, got ${observedDefect?._tag}`)
    expect(observedDefect.defect).toBe(defect)
  })

  it("delivers Interrupted through scoped Promise-backed layer provision", async () => {
    const Resource = Service.tag<{ readonly id: number }>()("InterruptedResource")
    let observed: Exit.Exit<unknown, unknown> | undefined
    let signalUsing: () => void = () => {}
    const using = new Promise<void>((resolve) => {
      signalUsing = resolve
    })

    const ResourceLive = Layer.fx(
      Resource,
      Fx.gen(function* () {
        const scope = yield* Scope.Tag
        yield* scope.addFinalizer((exit) =>
          // oxlint-disable-next-line require-yield
          Fx.gen(function* () {
            observed = exit
          }),
        )
        return { id: 1 }
      }),
    )
    const provided = Provide.layers(ResourceLive)(
      Fx.gen(function* () {
        yield* Resource
        signalUsing()
        yield* Fx.yieldNow()
        yield* Fx.yieldNow()
        return 1
      }),
    )

    const fiber = Fx.runFork(provided)
    await using
    const exit = await fiber.interrupt()

    expect(exit._tag).toBe("Interrupted")
    expect(observed).toEqual(exit)
  })
})
