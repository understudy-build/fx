import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest"

import { Duration } from "../../duration/index.ts"
import { Exit } from "../../exit/index.ts"
import { pipe } from "../../functions/pipe.ts"
import { Layer } from "../../layer/index.ts"
import { Provide } from "../../provide/index.ts"
import { Result } from "../../result/index.ts"
import { Schedule } from "../../schedule/index.ts"
import { Service } from "../../service/index.ts"
import { Fx } from "../index.ts"

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("Fx.retry", () => {
  it("treats an effect yielded as a value the same way the runtime does: as a typed failure", () => {
    let runs = 0
    const inner: Fx.Fx<number> = Fx.gen(function* () {
      runs += 1
      return yield* Fx.ok(1)
    })
    const bare = Fx.gen(function* () {
      const value = (yield inner) as number
      return value + 1
    })

    const direct = Fx.runSync(bare)
    const retried = Fx.runSync(Fx.retry(bare, Schedule.retries(2)))

    expect(runs).toBe(0)
    expect(direct).toEqual({ _tag: "Err", error: inner })
    expect(retried).toEqual({ _tag: "Err", error: inner })
  })

  it("is composable inside Fx.gen", () => {
    let attempts = 0

    const program = Fx.gen(function* () {
      const value = yield* Fx.retry(
        Fx.gen(function* () {
          attempts += 1
          if (attempts < 2) {
            return yield* Result.err("transient" as const)
          }
          return 10
        }),
        Schedule.retries(2),
      )

      return value + 1
    })

    const exit = Fx.runSync(program)
    expect(exit).toEqual(Exit.ok(11))
    expect(attempts).toBe(2)
  })

  it("tracks requirements for nested Fx.gen with retried inner Fx", () => {
    type ConfigService = { readonly baseUrl: string }
    const Config = Service.tag<ConfigService>()("NestedRetryConfig")
    const ConfigLive = Layer.ok(Config, { baseUrl: "https://nested.local" })

    let attempts = 0

    const inner = Fx.retry(
      Fx.gen(function* () {
        const config = yield* Config
        attempts += 1
        if (attempts < 2) {
          return yield* Result.err("transient" as const)
        }
        return config.baseUrl
      }),
      Schedule.retries(2),
    )

    const program = Fx.gen(function* () {
      const url = yield* inner
      return `nested:${url}`
    })

    expectTypeOf(program).toMatchTypeOf<Fx.Fx<string, "transient", "NestedRetryConfig">>()

    const exit = Fx.runSync(pipe(program, Provide.layers(ConfigLive)))
    expect(exit).toEqual(Exit.ok("nested:https://nested.local"))
    expect(attempts).toBe(2)
  })

  it("retries until success without delay", () => {
    let attempts = 0
    const flaky = Fx.gen(function* () {
      attempts += 1
      if (attempts < 3) {
        return yield* Result.err("transient" as const)
      }
      return "ok"
    })

    const retried = Fx.retry(flaky, Schedule.retries(5))

    const exit = Fx.runSync(retried)
    expect(exit).toEqual(Exit.ok("ok"))
    expect(attempts).toBe(3)
  })

  it("closes each abandoned attempt so its finally blocks run", () => {
    const events: string[] = []
    let attempts = 0
    const program = Fx.gen(function* () {
      try {
        attempts += 1
        if (attempts < 3) return yield* Fx.err("boom")
        return "ok"
      } finally {
        events.push(`finally:${attempts}`)
      }
    })

    expect(Fx.runSync(Fx.retry(program, Schedule.retries(5)))).toEqual(Exit.ok("ok"))
    expect(events).toEqual(["finally:1", "finally:2", "finally:3"])
  })

  it("returns the last error when retries are exhausted", () => {
    let attempts = 0
    const alwaysFail = Fx.gen(function* () {
      attempts += 1
      return yield* Result.err("still-failing" as const)
    })

    const exit = Fx.runSync(Fx.retry(alwaysFail, Schedule.retries(2)))
    expect(exit).toEqual(Exit.err("still-failing"))
    expect(attempts).toBe(3)
  })

  it("does not retry defects", () => {
    let attempts = 0
    const crashing = Fx.sync(() => {
      attempts += 1
      throw new Error("boom")
    })

    const exit = Fx.runSync(Fx.retry(crashing, Schedule.retries(10)))
    if (!Exit.isDefect(exit)) throw new Error(`expected Defect, got ${exit._tag}`)
    expect((exit.defect as Error).message).toBe("boom")
    expect(attempts).toBe(1)
  })

  it("suspends on delayed schedules", async () => {
    let attempts = 0
    const flaky = Fx.gen(function* () {
      attempts += 1
      if (attempts === 1) {
        return yield* Result.err("retry-once" as const)
      }
      return 42
    })

    const retried = Fx.retry(flaky, Schedule.fixed({ retries: 2, delay: 1 }))

    const exit = await Fx.runPromise(retried)
    expect(exit).toEqual(Exit.ok(42))
    expect(attempts).toBe(2)
  })

  it("interrupts a pending retry delay", async () => {
    let attempts = 0
    const flaky = Fx.gen(function* () {
      attempts += 1
      return yield* Result.err("transient" as const)
    })
    const fiber = Fx.runFork(Fx.retry(flaky, Schedule.fixed({ retries: 3, delay: 60_000 })))
    await new Promise((resolve) => setTimeout(resolve, 0))

    const startedAt = Date.now()
    const exit = await fiber.interrupt()

    expect(exit._tag).toBe("Interrupted")
    expect(attempts).toBe(1)
    expect(Date.now() - startedAt).toBeLessThan(1_000)
  })

  it("accepts branded duration inputs for fixed schedules", async () => {
    vi.useFakeTimers()
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout")

    let attempts = 0
    const flaky = Fx.gen(function* () {
      attempts += 1
      if (attempts === 1) {
        return yield* Result.err("retry-once" as const)
      }
      return 42
    })

    const runPromise = Fx.runPromise(Fx.retry(flaky, Schedule.fixed({ retries: 2, delay: Duration.seconds(1) })))
    await vi.runAllTimersAsync()
    const exit = await runPromise

    expect(exit._tag).toBe("Ok")
    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 1_000)
  })

  it("accepts string duration inputs for fixed schedules", async () => {
    vi.useFakeTimers()
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout")

    let attempts = 0
    const flaky = Fx.gen(function* () {
      attempts += 1
      if (attempts === 1) {
        return yield* Result.err("retry-once" as const)
      }
      return 42
    })

    const runPromise = Fx.runPromise(Fx.retry(flaky, Schedule.fixed({ retries: 2, delay: "0.01 seconds" })))
    await vi.runAllTimersAsync()
    const exit = await runPromise

    expect(exit._tag).toBe("Ok")
    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 10)
  })

  it("applies exponential delays", async () => {
    vi.useFakeTimers()
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout")

    let attempts = 0
    const flaky = Fx.gen(function* () {
      attempts += 1
      if (attempts <= 2) {
        return yield* Result.err("network" as const)
      }
      return "ok"
    })

    const retried = Fx.retry(
      flaky,
      Schedule.exponential({
        retries: 3,
        baseDelay: Duration.millis(10),
        factor: 2,
        maxDelay: "1 seconds",
      }),
    )

    const runPromise = Fx.runPromise(retried)
    await vi.runAllTimersAsync()
    const exit = await runPromise

    expect(exit._tag).toBe("Ok")
    expect(attempts).toBe(3)
    expect(setTimeoutSpy).toHaveBeenCalledTimes(2)
    expect(setTimeoutSpy.mock.calls[0]?.[1]).toBe(10)
    expect(setTimeoutSpy.mock.calls[1]?.[1]).toBe(20)
  })

  it("preserves service passthrough when combined with Provide.layers()", () => {
    type ConfigService = { readonly baseUrl: string }
    const Config = Service.tag<ConfigService>()("ConfigRetry")
    const ConfigLive = Layer.ok(Config, { baseUrl: "https://api.local" })

    let attempts = 0
    const flaky = Fx.gen(function* () {
      const config = yield* Config
      attempts += 1
      if (attempts === 1) {
        return yield* Result.err("transient" as const)
      }
      return config.baseUrl
    })

    const provided = pipe(Fx.retry(flaky, Schedule.retries(2)), Provide.layers(ConfigLive))
    const exit = Fx.runSync(provided)

    expect(exit).toEqual(Exit.ok("https://api.local"))
    expect(attempts).toBe(2)
  })

  it("keeps suspension out of the public Fx type", () => {
    const program = Fx.sync(() => 1)
    const suspending = Fx.gen(function* () {
      yield* Fx.promise(() => Promise.resolve())
      return 1
    })

    expectTypeOf(Fx.retry(program, Schedule.retries(1))).toMatchTypeOf<Fx.Fx<number>>()
    expectTypeOf(Fx.retry(program, Schedule.fixed({ retries: 1, delay: 10 }))).toMatchTypeOf<Fx.Fx<number>>()
    expectTypeOf(Fx.retry(suspending, Schedule.retries(1))).toMatchTypeOf<Fx.Fx<number>>()
    expectTypeOf(pipe(program, Fx.retry(Schedule.retries(1)))).toMatchTypeOf<Fx.Fx<number>>()
  })
})
