import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fiber } from "../../fiber/index.ts"
import { Fx } from "../index.ts"

describe("Fx.sleep", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("resumes after the duration", async () => {
    const run = Fx.runPromise(
      Fx.gen(function* () {
        yield* Fx.sleep("2 seconds")
        return "done"
      }),
    )

    await vi.advanceTimersByTimeAsync(1_999)
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)

    expect(await run).toEqual(Exit.ok("done"))
  })

  it("waits past the setTimeout limit", async () => {
    const after = vi.fn<() => void>()
    const run = Fx.runPromise(
      Fx.gen(function* () {
        yield* Fx.sleep("30 days")
        after()
      }),
    )

    await vi.advanceTimersByTimeAsync(29 * 86_400_000)
    expect(after).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(86_400_000)

    expect(await run).toEqual(Exit.ok(undefined))
    expect(after).toHaveBeenCalledOnce()
  })

  it("cancels the timer when the fiber is interrupted", async () => {
    const fiber = Fx.runFork(Fx.sleep(60_000))
    await vi.advanceTimersByTimeAsync(0)

    const exit = await Fx.runPromise(Fiber.interrupt(fiber))

    expect(exit).toEqual(Exit.ok({ _tag: "Interrupted", fiberId: fiber.id }))
    expect(vi.getTimerCount()).toBe(0)
  })

  it("defects on an invalid duration when run", () => {
    const program = Fx.sleep(Number.NaN)

    expect(Fx.runSync(program)._tag).toBe("Defect")
  })
})

describe("Fx.runPromise signal", () => {
  it("interrupts the run when the signal aborts and runs finalizers", async () => {
    const controller = new AbortController()
    const released = vi.fn<() => void>()
    const run = Fx.runPromise(
      Fx.ensuring(
        Fx.promise(() => new Promise(() => {})),
        () => Fx.sync(released),
      ),
      { signal: controller.signal },
    )

    controller.abort()

    expect((await run)._tag).toBe("Interrupted")
    expect(released).toHaveBeenCalledOnce()
  })

  it("never starts the run for an already aborted signal", async () => {
    const started = vi.fn<() => void>()

    const exit = await Fx.runPromise(Fx.sync(started), { signal: AbortSignal.abort() })

    expect(exit._tag).toBe("Interrupted")
    expect(started).not.toHaveBeenCalled()
  })
})
