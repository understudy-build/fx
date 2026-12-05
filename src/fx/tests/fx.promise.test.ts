import { describe, expect, expectTypeOf, it } from "vitest"

import { Data } from "../../data/index.ts"
import type { Exit } from "../../exit/index.ts"
import { Fx } from "../index.ts"

class RequestError extends Data.TaggedError("RequestError")<{ readonly cause: unknown }> {}

describe("Fx Promise interop", () => {
  it("lifts lazy PromiseLike computations into the single Fx type", async () => {
    let executions = 0
    const computation = Fx.promise(() => {
      executions += 1
      return Promise.resolve(42)
    })

    expectTypeOf(computation).toEqualTypeOf<Fx.Fx<number>>()
    expect(executions).toBe(0)
    await expect(Fx.runPromise(computation)).resolves.toEqual({ _tag: "Ok", value: 42 })
    expect(executions).toBe(1)
  })

  it("maps synchronous throws and Promise rejections into the typed error channel", async () => {
    const rejected = new Error("boom")
    const fromRejection = Fx.tryPromise({
      try: () => Promise.reject(rejected),
      catch: (cause) => new RequestError({ cause }),
    })
    const fromThrow = Fx.tryPromise({
      try: () => {
        throw rejected
      },
      catch: (cause) => new RequestError({ cause }),
    })

    expectTypeOf(fromRejection).toEqualTypeOf<Fx.Fx<never, RequestError>>()
    const rejectionExit = await Fx.runPromise(fromRejection)
    const throwExit = await Fx.runPromise(fromThrow)

    if (rejectionExit._tag !== "Err") throw new Error(`expected Err, got ${rejectionExit._tag}`)
    if (throwExit._tag !== "Err") throw new Error(`expected Err, got ${throwExit._tag}`)

    expect(rejectionExit.error).toBeInstanceOf(RequestError)
    expect(rejectionExit.error.cause).toBe(rejected)
    expect(throwExit.error).toBeInstanceOf(RequestError)
    expect(throwExit.error.cause).toBe(rejected)
  })

  it("composes Promise work through an ordinary generator", async () => {
    const computation = Fx.gen(function* () {
      const value = yield* Fx.promise(() => Promise.resolve(2))
      return value + 1
    })

    expectTypeOf(computation).toEqualTypeOf<Fx.Fx<number>>()
    await expect(Fx.runPromise(computation)).resolves.toEqual({ _tag: "Ok", value: 3 })
  })

  it("reports suspension as a defect at the synchronous terminal", () => {
    const exit = Fx.runSync(Fx.promise(() => Promise.resolve(1)))

    expect(exit).toMatchObject({ _tag: "Defect", defect: expect.any(Fx.AsyncBoundaryError) })
  })

  it("never starts suspended work at the synchronous terminal and still runs enclosing finalizers", () => {
    let started = false
    let released: Exit.Exit<number, never> | undefined
    const program = Fx.ensuring(
      Fx.gen(function* () {
        const value = yield* Fx.promise(() => {
          started = true
          return Promise.resolve(1)
        })
        return value + 1
      }),
      (exit) =>
        Fx.sync(() => {
          released = exit
        }),
    )

    const exit = Fx.runSync(program)

    expect(started).toBe(false)
    expect(exit).toMatchObject({ _tag: "Defect", defect: expect.any(Fx.AsyncBoundaryError) })
    expect(released?._tag).toBe("Defect")
  })

  it("aborts active Promise adapters when their fiber is interrupted", async () => {
    let observedSignal: AbortSignal | undefined
    let startedResolve: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      startedResolve = resolve
    })
    const computation = Fx.promise((signal) => {
      observedSignal = signal
      startedResolve?.()
      return new Promise<never>(() => {})
    })

    const fiber = Fx.runFork(computation)
    await started
    const exit = await fiber.interrupt()

    expect(observedSignal?.aborted).toBe(true)
    expect(exit).toEqual({ _tag: "Interrupted", fiberId: fiber.id })
  })

  it("owns interruption state per execution when an Fx value is reused", async () => {
    const signals: AbortSignal[] = []
    let startedResolve: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      startedResolve = resolve
    })
    const computation = Fx.promise((signal) => {
      signals.push(signal)
      if (signals.length === 2) startedResolve?.()
      return new Promise<never>(() => {})
    })

    const first = Fx.runFork(computation)
    const second = Fx.runFork(computation)
    await started

    await first.interrupt()

    expect(signals).toHaveLength(2)
    expect(signals[0]?.aborted).toBe(true)
    expect(signals[1]?.aborted).toBe(false)

    await second.interrupt()
  })
})
