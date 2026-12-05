import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fiber } from "../../fiber/index.ts"
import { pipe } from "../../functions/pipe.ts"
import { Layer } from "../../layer/index.ts"
import { Provide } from "../../provide/index.ts"
import { Result } from "../../result/index.ts"
import { Service } from "../../service/index.ts"
import { Fx } from "../index.ts"

const deferred = <A = void>() => {
  let resolve!: (value: A | PromiseLike<A>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<A>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

/** Resolve a settled promise's Exit, or `undefined` if it is still pending. */
const settled = async <A>(promise: Promise<A>): Promise<A | undefined> => {
  let value: A | undefined
  void promise.then((resolved) => {
    value = resolved
  })
  await vi.advanceTimersByTimeAsync(0)
  return value
}

describe("Fx.forEach", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("uses unbounded concurrency by default", async () => {
    const gate = deferred()

    let running = 0
    let maxRunning = 0

    const program = Fx.forEach([1, 2, 3], (n) =>
      Fx.gen(function* () {
        running += 1
        maxRunning = Math.max(maxRunning, running)
        yield* Fx.promise(() => gate.promise)
        running -= 1
        return n
      }),
    )

    const runPromise = Fx.runPromise(program)
    await vi.advanceTimersByTimeAsync(0)

    expect(maxRunning).toBe(3)

    gate.resolve()

    const exit = await runPromise
    expect(exit).toEqual(Exit.ok([1, 2, 3]))
  })

  it("respects numeric concurrency limits", async () => {
    const gate = deferred()

    let running = 0
    let maxRunning = 0

    const program = Fx.forEach(
      [1, 2, 3, 4],
      (n) =>
        Fx.gen(function* () {
          running += 1
          maxRunning = Math.max(maxRunning, running)
          yield* Fx.promise(() => gate.promise)
          running -= 1
          return n
        }),
      { concurrency: 2 },
    )

    const runPromise = Fx.runPromise(program)
    await vi.advanceTimersByTimeAsync(0)

    expect(maxRunning).toBe(2)

    gate.resolve()

    const exit = await runPromise
    expect(exit).toEqual(Exit.ok([1, 2, 3, 4]))
  })

  it("fails fast with the first observed typed error", async () => {
    const program = Fx.forEach([1, 2, 3], (n) =>
      Fx.gen(function* () {
        if (n === 2) {
          yield* Fx.promise(() => sleep(1))
          return yield* Result.err("fast-failure" as const)
        }

        yield* Fx.promise(() => sleep(20))
        return n
      }),
    )

    const run = Fx.runPromise(program)
    await vi.runAllTimersAsync()
    const exit = await run

    expect(exit).toEqual(Exit.err("fast-failure"))
  })

  it("does not execute queued work after fail-fast when concurrency is limited", async () => {
    let secondRan = false

    const program = Fx.forEach(
      [1, 2],
      (n) =>
        Fx.gen(function* () {
          if (n === 1) {
            return yield* Result.err("boom" as const)
          }

          secondRan = true
          return n
        }),
      { concurrency: 1 },
    )

    const exit = await Fx.runPromise(program)

    expect(exit._tag).toBe("Err")
    expect(secondRan).toBe(false)
  })

  it("preserves input ordering in collected results", async () => {
    const program = Fx.forEach([1, 2, 3], (n) =>
      Fx.gen(function* () {
        yield* Fx.promise(() => sleep((4 - n) * 10))
        return n * 10
      }),
    )

    const run = Fx.runPromise(program)
    await vi.runAllTimersAsync()
    const exit = await run

    expect(exit).toEqual(Exit.ok([10, 20, 30]))
  })

  it("runs suspended children concurrently, not one after another", async () => {
    const program = Fx.forEach([1, 2, 3, 4, 5], (n) =>
      Fx.gen(function* () {
        yield* Fx.promise(() => sleep(40))
        return n
      }),
    )

    const run = Fx.runPromise(program)
    await vi.advanceTimersByTimeAsync(39)
    expect(await settled(run)).toBeUndefined()

    // One child's worth of time completes all five; serial execution would need 5 x 40.
    await vi.advanceTimersByTimeAsync(1)
    expect(await settled(run)).toEqual({ _tag: "Ok", value: [1, 2, 3, 4, 5] })
  })

  it("aborts siblings' Promise adapters when one child fails", async () => {
    let aborted = false

    const program = Fx.forEach([1, 2], (n) =>
      Fx.gen(function* () {
        if (n === 1) {
          yield* Fx.promise(() => sleep(1))
          return yield* Result.err("boom" as const)
        }
        yield* Fx.promise(
          (signal) =>
            new Promise<void>((resolve) => {
              signal.addEventListener("abort", () => {
                aborted = true
                resolve()
              })
              setTimeout(resolve, 200)
            }),
        )
        return n
      }),
    )

    const run = Fx.runPromise(program)
    await vi.advanceTimersByTimeAsync(1)

    // The failure at 1 ms settles the run long before the sibling's 200 ms timer.
    expect(await settled(run)).toEqual({ _tag: "Err", error: "boom" })
    expect(aborted).toBe(true)
  })

  it("runs sequentially on the current fiber when concurrency is 1", () => {
    const order: number[] = []
    const program = Fx.forEach(
      [1, 2, 3],
      (n) =>
        Fx.gen(function* () {
          order.push(n)
          return yield* Fx.ok(n * 2)
        }),
      { concurrency: 1 },
    )

    expect(Fx.runSync(program)).toEqual({ _tag: "Ok", value: [2, 4, 6] })
    expect(order).toEqual([1, 2, 3])
  })

  it("surfaces a child defect and stops the other children", async () => {
    let secondFinished = false
    const program = Fx.forEach([1, 2], (n) =>
      Fx.gen(function* () {
        if (n === 1) {
          yield* Fx.promise(() => sleep(1))
          throw new Error("kaboom")
        }
        yield* Fx.promise(() => sleep(50))
        secondFinished = true
        return n
      }),
    )

    const run = Fx.runPromise(program)
    await vi.advanceTimersByTimeAsync(1)
    const exit = await settled(run)

    expect(exit).toEqual(Exit.defect(new Error("kaboom")))

    // Even after the second child's timer would have fired, it never resumes.
    await vi.runAllTimersAsync()
    expect(secondFinished).toBe(false)
  })

  it("interrupts children when the parent fiber is interrupted", async () => {
    let aborted = 0
    const program = Fx.forEach([1, 2, 3], () =>
      Fx.promise(
        (signal) =>
          new Promise<void>((resolve) => {
            signal.addEventListener("abort", () => {
              aborted += 1
              resolve()
            })
            setTimeout(resolve, 200)
          }),
      ),
    )

    const fiber = Fx.runFork(program)
    await vi.advanceTimersByTimeAsync(0)
    const exit = await Fx.runPromise(Fiber.interrupt(fiber))

    expect(exit).toEqual({ _tag: "Ok", value: { _tag: "Interrupted", fiberId: fiber.id } })
    expect(aborted).toBe(3)
  })

  it("runs each effect and discards results with Fx.forEachDiscard", async () => {
    const seen: number[] = []
    const program = Fx.forEachDiscard([1, 2, 3], (n) => Fx.sync(() => seen.push(n)), { concurrency: 2 })

    expect(await Fx.runPromise(program)).toEqual(Exit.ok(undefined))
    expect(seen.toSorted((a, b) => a - b)).toEqual([1, 2, 3])
  })

  it("stops Fx.forEachDiscard at the first failure", () => {
    const seen: number[] = []
    const program = Fx.forEachDiscard(
      [1, 2, 3],
      (n) => (n === 2 ? Fx.err("two" as const) : Fx.sync(() => void seen.push(n))),
      { concurrency: 1 },
    )

    expect(Fx.runSync(program)).toEqual(Exit.err("two"))
    expect(seen).toEqual([1])
  })

  it("collects fresh results on every run", () => {
    const program = Fx.forEach([1, 2], (n) => Fx.sync(() => n), { concurrency: 1 })

    const first = Fx.runSync(program)
    const second = Fx.runSync(program)

    expect(first).toEqual(Exit.ok([1, 2]))
    expect(second).toEqual(Exit.ok([1, 2]))
    if (first._tag !== "Ok" || second._tag !== "Ok") throw new Error("expected both runs to succeed")
    expect(first.value).not.toBe(second.value)
  })

  it("supports mapped Fx that may suspend", async () => {
    const program = Fx.forEach([1, 2, 3], (n) =>
      n % 2 === 0
        ? Fx.gen(function* () {
            yield* Fx.promise(() => sleep(0))
            return n * 2
          })
        : Fx.sync(() => n * 2),
    )

    const run = Fx.runPromise(program)
    await vi.runAllTimersAsync()
    const exit = await run

    expect(exit).toEqual(Exit.ok([2, 4, 6]))
  })

  it("preserves requirements and works with Provide.layers()", async () => {
    type ConfigService = { readonly prefix: string }
    const Config = Service.tag<ConfigService>()("ForEachConfig")
    const ConfigLive = Layer.ok(Config, { prefix: "cfg:" })

    const program = Fx.forEach(["a", "b"], (value) =>
      Fx.gen(function* () {
        const config = yield* Config
        return `${config.prefix}${value}`
      }),
    )

    expectTypeOf(program).toMatchTypeOf<Fx.Fx<Array<string>, never, "ForEachConfig">>()

    const provided = pipe(program, Provide.layers(ConfigLive))
    const exit = await Fx.runPromise(provided)

    expect(exit).toEqual(Exit.ok(["cfg:a", "cfg:b"]))
  })

  it("supports data-first and data-last styles", async () => {
    const dataFirst = Fx.forEach([1, 2, 3], (n) => Fx.sync(() => n + 1), { concurrency: 1 })

    const dataLast = pipe(
      [1, 2, 3],
      Fx.forEach((n) => Fx.sync(() => n + 1), { concurrency: 1 }),
    )

    const firstExit = await Fx.runPromise(dataFirst)
    const lastExit = await Fx.runPromise(dataLast)

    expect(firstExit).toEqual(Exit.ok([2, 3, 4]))
    expect(lastExit).toEqual(Exit.ok([2, 3, 4]))
  })
})
