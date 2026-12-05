import { describe, expect, it } from "vitest"

import * as Context from "../../context/context.ts"
import { Data } from "../../data/index.ts"
import { Exit } from "../../exit/index.ts"
import { Provide } from "../../provide/index.ts"
import { Result } from "../../result/index.ts"
import { Service } from "../../service/index.ts"
import { getRuntimeState, interruptibleAsync, withRuntimeState } from "../fx.runtime.ts"
import { Fx } from "../index.ts"

const RuntimeToken = Service.tag<string>()("RuntimeToken")

describe("Fx runtime state", () => {
  it("keeps tagged errors that collide with runtime instruction tags", () => {
    class YieldNowError extends Data.TaggedError("YieldNow") {}
    const error = new YieldNowError()

    const exit = Fx.runSync(
      Fx.gen(function* () {
        yield* error
        return undefined
      }),
    )

    if (!Exit.isErr(exit)) throw new Error(`expected Err, got ${exit._tag}`)
    expect(exit.error).toBe(error)
  })

  it("restores parent runtime state after nested success", () => {
    const nested = withRuntimeState(
      Fx.gen(function* () {
        const state = yield* getRuntimeState()
        return state.logFields["requestId"]
      }),
      (state) => ({
        ...state,
        logFields: {
          ...state.logFields,
          requestId: "req-1",
        },
      }),
    )

    const program = Fx.gen(function* () {
      const before = yield* getRuntimeState()
      const inside = yield* nested
      const after = yield* getRuntimeState()

      return {
        before: before.logFields["requestId"],
        inside,
        after: after.logFields["requestId"],
      }
    })

    const exit = Fx.runSync(program)

    expect(exit).toEqual({
      _tag: "Ok",
      value: {
        before: undefined,
        inside: "req-1",
        after: undefined,
      },
    })
  })

  it("restores parent runtime state after nested typed failure", () => {
    const nested = withRuntimeState(
      Fx.gen(function* () {
        yield* Result.err("boom" as const)
        return undefined
      }),
      (state) => ({
        ...state,
        logFields: {
          ...state.logFields,
          requestId: "req-1",
        },
      }),
    )

    const program = Fx.gen(function* () {
      const result = yield* nested
      return result
    })

    const exit = Fx.runSync(program)

    expect(exit).toEqual({
      _tag: "Err",
      error: "boom",
    })
  })

  it("resolves services from runtime state", () => {
    const program = withRuntimeState(
      Fx.gen(function* () {
        return yield* RuntimeToken
      }),
      (state) => ({
        ...state,
        services: Context.make(RuntimeToken, "from-runtime"),
      }),
    )

    const exit = Fx.runSync(program as unknown as Fx.Fx<string>)

    expect(exit).toEqual({
      _tag: "Ok",
      value: "from-runtime",
    })
  })

  it("runs interruptible async instructions", async () => {
    const fx = interruptibleAsync(
      async () => Result.ok(42),
      () => undefined,
    )

    await expect(Fx.runPromise(fx)).resolves.toEqual({
      _tag: "Ok",
      value: 42,
    })
  })

  it("interrupts active interruptible async instructions", async () => {
    let interrupted = false
    let resolveInterrupted: (() => void) | undefined
    let resolveStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve
    })

    const fx = interruptibleAsync(
      async () => {
        resolveStarted?.()
        await new Promise<void>((resolve) => {
          resolveInterrupted = resolve
        })
        return Result.ok(1)
      },
      () => {
        interrupted = true
        resolveInterrupted?.()
      },
    )

    const fiber = Fx.runFork(fx)
    await started
    const exit = await fiber.interrupt()

    expect(interrupted).toBe(true)
    expect(exit).toEqual({
      _tag: "Interrupted",
      fiberId: fiber.id,
    })
  })
})

describe("Fx runtime generator closing", () => {
  it("runs finally blocks when a typed failure stops the generator", () => {
    const events: string[] = []
    const program = Fx.gen(function* () {
      try {
        yield* Fx.err("boom")
        return "unreachable"
      } finally {
        events.push("finally")
      }
    })

    expect(Fx.runSync(program)).toEqual(Exit.err("boom"))
    expect(events).toEqual(["finally"])
  })

  it("interprets effects delegated from a finally block", () => {
    const events: string[] = []
    const inner = Fx.gen(function* () {
      try {
        yield* Fx.err("boom")
      } finally {
        events.push(yield* RuntimeToken)
      }
    })
    const program = Fx.gen(function* () {
      const exit = yield* Fx.exit(inner)
      events.push(exit._tag)
      return exit
    })

    const exit = Fx.runSync(Provide.service(RuntimeToken, "token")(program))

    expect(exit).toEqual(Exit.ok(Exit.err("boom")))
    expect(events).toEqual(["token", "Err"])
  })

  it("runs finally blocks when the fiber is interrupted", async () => {
    const events: string[] = []
    let started: (() => void) | undefined
    const ready = new Promise<void>((resolve) => {
      started = resolve
    })
    const program = Fx.gen(function* () {
      try {
        yield* Fx.promise(
          () =>
            new Promise<void>((resolve) => {
              started?.()
              setTimeout(resolve, 5)
            }),
        )
        yield* Fx.yieldNow()
        return "unreachable"
      } finally {
        events.push("finally")
      }
    })

    const fiber = Fx.runFork(program)
    await ready
    const exit = await fiber.interrupt()

    expect(exit._tag).toBe("Interrupted")
    expect(events).toEqual(["finally"])
  })
})

describe("Fx runtime finally contract", () => {
  it("finishes nested cleanup before replaying the pending interruption", async () => {
    const started = Promise.withResolvers<void>()
    const cleaning = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const events: string[] = []
    const program = Fx.ensuring(
      Fx.promise(() => {
        started.resolve()
        return new Promise<never>(() => {})
      }),
      () =>
        Fx.gen(function* () {
          yield* Fx.ensuring(
            Fx.promise(() => {
              cleaning.resolve()
              return release.promise
            }),
            () => Fx.sync(() => void events.push("inner")),
          )
          events.push("outer")
        }),
    )
    const fiber = Fx.runFork(program)
    await started.promise
    const interrupted = fiber.interrupt()
    await cleaning.promise
    expect(events).toEqual([])
    release.resolve()

    expect(await interrupted).toEqual({ _tag: "Interrupted", fiberId: fiber.id })
    expect(events).toEqual(["inner", "outer"])
  })

  it("wraps a failure raised inside finally into a FinalizationDefect around the original exit", () => {
    const program = Fx.gen(function* () {
      try {
        yield* Fx.err("boom")
      } finally {
        yield* Fx.err("cleanup-failed")
      }
    })

    const exit = Fx.runSync(program)

    expect(exit).toMatchObject({
      _tag: "Defect",
      defect: {
        _tag: "FinalizationDefect",
        originalExit: Exit.err("boom"),
        defects: [expect.objectContaining({ message: expect.stringContaining("typed failure") })],
      },
    })
  })

  it("masks pending interruption while finally runs", async () => {
    const events: string[] = []
    let started: (() => void) | undefined
    const ready = new Promise<void>((resolve) => {
      started = resolve
    })
    const program = Fx.gen(function* () {
      try {
        yield* Fx.promise(
          () =>
            new Promise<void>((resolve) => {
              started?.()
              setTimeout(resolve, 5)
            }),
        )
        yield* Fx.yieldNow()
      } finally {
        yield* Fx.yieldNow()
        events.push("after-yield")
      }
    })

    const fiber = Fx.runFork(program)
    await ready
    const exit = await fiber.interrupt()

    expect(exit).toEqual({ _tag: "Interrupted", fiberId: fiber.id })
    expect(events).toEqual(["after-yield"])
  })
})
