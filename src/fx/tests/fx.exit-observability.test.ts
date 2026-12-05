import { describe, expect, it } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fx } from "../index.ts"

describe("Fx exit observation", () => {
  it("captures and replays a successful effect", () => {
    const program = Fx.gen(function* () {
      const observed = yield* Fx.exit(Fx.sync(() => 42))

      expect(observed).toEqual({ _tag: "Ok", value: 42 })
      return yield* Fx.fromExit(observed)
    })

    expect(Fx.runSync(program)).toEqual({ _tag: "Ok", value: 42 })
  })

  it("preserves failure payloads while capturing and replaying every exit variant", () => {
    const typedError = { _tag: "TypedError", detail: "boom" } as const
    const defect = { _tag: "DefectPayload", detail: "broken" } as const

    const capturedError = Fx.runSync(
      Fx.exit(
        Fx.gen(function* () {
          return yield* Fx.err(typedError)
        }),
      ),
    )
    const capturedDefect = Fx.runSync(
      Fx.exit(
        Fx.sync(() => {
          throw defect
        }),
      ),
    )
    const capturedInterruption = Fx.runSync(Fx.exit(Fx.fromExit(Exit.interrupted(17))))

    expect(capturedError).toEqual({ _tag: "Ok", value: { _tag: "Err", error: typedError } })
    expect(capturedDefect).toEqual({ _tag: "Ok", value: { _tag: "Defect", defect } })
    expect(capturedInterruption).toEqual({
      _tag: "Ok",
      value: { _tag: "Interrupted", fiberId: 17 },
    })

    if (capturedError._tag !== "Ok" || capturedDefect._tag !== "Ok" || capturedInterruption._tag !== "Ok") {
      throw new Error("Expected captured exits")
    }

    expect(Fx.runSync(Fx.fromExit(capturedError.value))).toEqual({ _tag: "Err", error: typedError })
    expect(Fx.runSync(Fx.fromExit(capturedDefect.value))).toEqual({ _tag: "Defect", defect })
    expect(Fx.runSync(Fx.fromExit(capturedInterruption.value))).toEqual({ _tag: "Interrupted", fiberId: 17 })
  })

  it("turns malformed replay values into diagnostic defects", () => {
    const malformed = { _tag: "Unknown" } as unknown as Exit.Exit<number, string>

    const replayed = Fx.runSync(Fx.fromExit(malformed))

    if (replayed._tag !== "Defect") throw new Error(`expected Defect, got ${replayed._tag}`)
    expect(replayed.defect).toBeInstanceOf(TypeError)
    expect(String(replayed.defect)).toContain("unknown Exit tag")
  })

  it("acknowledges a captured interruption so the generator can observe and replay it", async () => {
    const events: string[] = []
    let markStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })

    const program = Fx.gen(function* () {
      const observed = yield* Fx.exit(
        Fx.gen(function* () {
          markStarted?.()
          while (true) {
            yield* Fx.yieldNow()
          }
        }),
      )

      events.push(`captured:${observed._tag}`)
      return yield* Fx.fromExit(observed)
    })

    const fiber = Fx.runFork(program)
    await started
    const result = await fiber.interrupt()

    expect(events).toEqual(["captured:Interrupted"])
    expect(result).toEqual({ _tag: "Interrupted", fiberId: fiber.id })
  })

  it("captures an interruption requested while the nested async effect is awaiting", async () => {
    const events: string[] = []
    let markStarted: (() => void) | undefined
    let release: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    const barrier = new Promise<void>((resolve) => {
      release = resolve
    })

    const program = Fx.gen(function* () {
      const observed = yield* Fx.exit(
        Fx.gen(function* () {
          markStarted?.()
          yield* Fx.promise(() => barrier)
          return 1
        }),
      )

      events.push(`captured:${observed._tag}`)
      return yield* Fx.fromExit(observed)
    })

    const fiber = Fx.runFork(program)
    await started
    void fiber.interrupt()
    release?.()
    const result = await fiber.await()

    expect(events).toEqual(["captured:Interrupted"])
    expect(result).toEqual({ _tag: "Interrupted", fiberId: fiber.id })
  })

  it("does not clear an interruption requested after capture", async () => {
    const events: string[] = []
    let markStarted: (() => void) | undefined
    let markCaptured: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    const captured = new Promise<void>((resolve) => {
      markCaptured = resolve
    })

    const program = Fx.gen(function* () {
      const observed = yield* Fx.exit(
        Fx.gen(function* () {
          markStarted?.()
          while (true) {
            yield* Fx.yieldNow()
          }
        }),
      )

      events.push(`captured:${observed._tag}`)
      markCaptured?.()
      yield* Fx.yieldNow()
      events.push("replay")
      return yield* Fx.fromExit(observed)
    })

    const fiber = Fx.runFork(program)
    await started
    void fiber.interrupt()
    await captured
    const result = await fiber.interrupt()

    expect(events).toEqual(["captured:Interrupted"])
    expect(result).toEqual({ _tag: "Interrupted", fiberId: fiber.id })
  })

  it("does not capture an interruption observed before Fx.exit begins", async () => {
    const events: string[] = []
    let markReady: (() => void) | undefined
    let release: (() => void) | undefined
    const ready = new Promise<void>((resolve) => {
      markReady = resolve
    })
    const barrier = new Promise<void>((resolve) => {
      release = resolve
    })

    const program = Fx.gen(function* () {
      markReady?.()
      yield* Fx.promise(() => barrier)
      const observed = yield* Fx.exit(Fx.sync(() => 1))
      events.push(`captured:${observed._tag}`)
      return observed
    })

    const fiber = Fx.runFork(program)
    await ready
    void fiber.interrupt()
    release?.()
    const result = await fiber.await()

    expect(events).toEqual([])
    expect(result).toEqual({ _tag: "Interrupted", fiberId: fiber.id })
  })
})
