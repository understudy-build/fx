import { afterEach, describe, expect, it, vi } from "vitest"

import { Fx } from "../../fx/index.ts"
import { Log } from "../../log/index.ts"
import { Provide } from "../../provide/index.ts"
import { Schedule } from "../../schedule/index.ts"
import { Schema } from "../../schema/index.ts"
import type { Service } from "../../service/index.ts"
import { Multithread } from "../index.ts"

type PoolKey = Service.Key<typeof Multithread.Pool>

const pooled = Provide.layers(Multithread.layer({ maxWorkers: 2 }))
const run = <A, E>(fx: Fx.Fx<A, E, PoolKey>) => Fx.runPromise(pooled(fx))

const shared = (): Int32Array<SharedArrayBuffer> => new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))

/** Sets the flag to 1 once started and to 2 once it sees cancellation. */
const untilCancelled = Multithread.fn(async (flag: Int32Array<SharedArrayBuffer>, ctx) => {
  Atomics.store(flag, 0, 1)
  while (!ctx.cancelled()) {
    // oxlint-disable-next-line no-await-in-loop -- The worker polls cancellation over time.
    await new Promise((resolve) => {
      setTimeout(resolve, 2)
    })
  }
  Atomics.store(flag, 0, 2)
  return "stopped"
})

const sleep = Multithread.fn(
  async (job: { readonly label: string; readonly ms: number; readonly fail: boolean }, ctx) => {
    await new Promise((resolve) => {
      setTimeout(resolve, job.ms)
    })
    return job.fail ? ctx.fail(job.label) : job.label
  },
  { error: Schema.string() },
)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("Multithread.fn", () => {
  it("runs the worker in a worker thread", async () => {
    const where = Multithread.fn(() => ("WorkerGlobalScope" in globalThis ? "worker" : "main"))

    expect(await run(where())).toEqual({ _tag: "Ok", value: "worker" })
  })

  it("spawns under a host Error.prepareStackTrace and restores it afterwards", async () => {
    const where = Multithread.fn(() => ("WorkerGlobalScope" in globalThis ? "worker" : "main"))
    const host: unknown = Reflect.get(Error, "prepareStackTrace")
    // A hook that hides the call sites the runtime parses to find its caller.
    const hostile = () => "rewritten by the host"
    Reflect.set(Error, "prepareStackTrace", hostile)
    try {
      expect(await run(where())).toEqual({ _tag: "Ok", value: "worker" })
      expect(Reflect.get(Error, "prepareStackTrace")).toBe(hostile)
    } finally {
      Reflect.set(Error, "prepareStackTrace", host)
    }
  })

  it("starts fresh work on every run, so Fx.retry re-runs the worker", async () => {
    const attempts = shared()
    const flaky = Multithread.fn(
      (counter: Int32Array<SharedArrayBuffer>, ctx) => (Atomics.add(counter, 0, 1) < 2 ? ctx.fail("not yet") : "done"),
      { error: Schema.string() },
    )

    const exit = await run(Fx.retry(flaky(attempts), Schedule.retries(3)))

    expect(exit).toEqual({ _tag: "Ok", value: "done" })
    expect(Atomics.load(attempts, 0)).toBe(3)
  })

  it("lets two fibers share one task value without sharing a run", async () => {
    const task = Multithread.fn((n: number) => n + 1)(41)

    const exit = await run(
      Fx.gen(function* () {
        const first = yield* Fx.fork(task)
        const second = yield* Fx.fork(task)
        yield* Fx.promise(() => first.interrupt())
        return yield* Fx.promise(() => second.await())
      }),
    )

    expect(exit).toEqual({ _tag: "Ok", value: { _tag: "Ok", value: 42 } })
  })

  it("returns Interrupted at once while the worker stops at its next ctx.cancelled() check", async () => {
    // Slot 0 is the worker state; slot 1 is a gate the worker waits on after it
    // sees cancellation, so it cannot report stopping before the test reads it.
    const flag = new Int32Array(new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT))
    const gated = Multithread.fn(async (cells: Int32Array<SharedArrayBuffer>, ctx) => {
      Atomics.store(cells, 0, 1)
      while (!ctx.cancelled()) {
        // oxlint-disable-next-line no-await-in-loop -- The worker polls cancellation over time.
        await new Promise((resolve) => {
          setTimeout(resolve, 2)
        })
      }
      Atomics.wait(cells, 1, 0, 5000)
      Atomics.store(cells, 0, 2)
      return "stopped"
    })
    const waitFor = (state: number) =>
      Fx.promise(() =>
        vi.waitFor(() => {
          expect(Atomics.load(flag, 0)).toBe(state)
        }),
      )

    const exit = await run(
      Fx.gen(function* () {
        const fiber = yield* Fx.fork(gated(flag))
        yield* waitFor(1)
        const interrupted = yield* Fx.promise(() => fiber.interrupt())
        const stateOnReturn = Atomics.load(flag, 0)
        Atomics.store(flag, 1, 1)
        Atomics.notify(flag, 1)
        yield* waitFor(2)
        return { interrupted: interrupted._tag, stateOnReturn }
      }),
    )

    expect(exit).toEqual({ _tag: "Ok", value: { interrupted: "Interrupted", stateOnReturn: 1 } })
  })

  it("copies buffer inputs by default", async () => {
    const bytes = new Uint8Array([1, 2, 3])
    const sum = Multithread.fn((input: Uint8Array) => input.reduce((total, byte) => total + byte, 0))

    expect(await run(sum(bytes))).toEqual({ _tag: "Ok", value: 6 })
    expect(bytes.byteLength).toBe(3)
  })

  it("moves a buffer marked with transfer", async () => {
    const bytes = new Uint8Array([1, 2, 3])
    const sum = Multithread.fn((input: Uint8Array) => input.reduce((total, byte) => total + byte, 0))

    expect(await run(sum(Multithread.transfer(bytes)))).toEqual({ _tag: "Ok", value: 6 })
    expect(bytes.byteLength).toBe(0)
  })

  it("decodes ctx.fail data through the error schema", async () => {
    const Odd = Schema.tagged("Odd", { value: Schema.number() })
    const half = Multithread.fn((n: number, ctx) => (n % 2 === 0 ? n / 2 : ctx.fail({ _tag: "Odd", value: n })), {
      error: Odd,
    })

    const exit = await run(half(3))

    expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "Odd", value: 3 } })
    expect(exit._tag === "Err" && Schema.is(Odd, exit.error)).toBe(true)
  })

  it("fails with WorkerError when the failure does not match the error schema", async () => {
    const reject = Multithread.fn((n: number, ctx) => ctx.fail(n), {
      error: Schema.pipe(Schema.number(), Schema.integer()),
    })

    const exit = await run(reject(1.5))

    expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "MultithreadWorkerError" } })
    expect(exit._tag === "Err" && exit.error instanceof Multithread.WorkerError).toBe(true)
  })

  it("fails with WorkerError carrying the message the worker threw", async () => {
    const boom = Multithread.fn(() => {
      throw new Error("kaboom")
    })

    const exit = await run(boom())

    expect(exit).toMatchObject({
      _tag: "Err",
      error: { _tag: "MultithreadWorkerError", message: "kaboom", cause: { name: "Error", message: "kaboom" } },
    })
  })

  it("returns a value shaped like a Result as plain data", async () => {
    const shaped = Multithread.fn(() => ({ _tag: "Ok", value: 1 }))

    expect(await run(shaped())).toEqual({ _tag: "Ok", value: { _tag: "Ok", value: 1 } })
  })

  it("passes the calling fiber's log fields and id to the worker", async () => {
    const read = Multithread.fn((_: void, ctx) => ({
      fiberId: ctx.runtime.fiberId,
      requestId: ctx.runtime.logFields["requestId"],
    }))

    const exit = await run(
      Provide.layers(Log.layer({ log: () => undefined }))(Log.withFields({ requestId: "req-1" })(read())),
    )

    expect(exit).toMatchObject({ _tag: "Ok", value: { fiberId: expect.any(Number), requestId: "req-1" } })
  })
})

describe("Multithread.layer", () => {
  const double = Multithread.fn((n: number) => n * 2)

  it("shares the pool between layers with the same maxWorkers", async () => {
    const exit = await run(
      Fx.gen(function* () {
        const inner = yield* pooled(double(1))
        const outer = yield* double(2)
        return [inner, outer]
      }),
    )

    expect(exit).toEqual({ _tag: "Ok", value: [2, 4] })
  })

  it("fails with ConflictError when maxWorkers differs from the running pool", async () => {
    const exit = await run(Provide.layers(Multithread.layer({ maxWorkers: 3 }))(double(1)))

    expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "MultithreadConflictError", requested: 3, active: 2 } })
  })

  it("fails with PoolError when the runtime already runs a pool it did not start", async () => {
    const runtime = await import("multithreading")
    const prepare: unknown = Reflect.get(Error, "prepareStackTrace")
    Reflect.set(Error, "prepareStackTrace", undefined)
    try {
      await runtime.spawn(() => 1).join()
    } finally {
      Reflect.set(Error, "prepareStackTrace", prepare)
    }

    try {
      expect(await run(double(1))).toMatchObject({ _tag: "Err", error: { _tag: "MultithreadPoolError" } })
    } finally {
      runtime.shutdown()
    }
  })

  it("fails with UnavailableError without SharedArrayBuffer", async () => {
    vi.stubGlobal("SharedArrayBuffer", undefined)

    expect(await run(double(1))).toMatchObject({
      _tag: "Err",
      error: { _tag: "MultithreadUnavailableError", missing: "SharedArrayBuffer" },
    })
  })

  it("rejects a maxWorkers that is not a positive integer", () => {
    expect(() => Multithread.layer({ maxWorkers: 0 })).toThrow(RangeError)
  })
})

describe("Multithread.map", () => {
  it("collects results in input order", async () => {
    const exit = await run(
      Multithread.map([30, 10, 20], async (ms: number) => {
        await new Promise((resolve) => {
          setTimeout(resolve, ms)
        })
        return ms * 2
      }),
    )

    expect(exit).toEqual({ _tag: "Ok", value: [60, 20, 40] })
  })

  it("copies every item, leaving the caller's buffers intact", async () => {
    const items = [new Uint8Array([1]), new Uint8Array([2, 3])]

    const exit = await run(Multithread.map(items, (bytes: Uint8Array) => bytes.length, { concurrency: 1 }))

    expect(exit).toEqual({ _tag: "Ok", value: [1, 2] })
    expect(items.map((bytes) => bytes.byteLength)).toEqual([1, 2])
  })
})

describe("Multithread.race", () => {
  it("settles with the first run to finish, even a failure", async () => {
    const exit = await run(
      Multithread.race([sleep({ label: "slow", ms: 40, fail: false }), sleep({ label: "fast", ms: 5, fail: true })]),
    )

    expect(exit).toEqual({ _tag: "Err", error: "fast" })
  })

  it("interrupts the losers so their workers see cancellation", async () => {
    const flag = shared()

    const exit = await run(
      Fx.gen(function* () {
        const winner = yield* Multithread.race([untilCancelled(flag), sleep({ label: "fast", ms: 5, fail: false })])
        yield* Fx.promise(() =>
          vi.waitFor(() => {
            expect(Atomics.load(flag, 0)).toBe(2)
          }),
        )
        return winner
      }),
    )

    expect(exit).toEqual({ _tag: "Ok", value: "fast" })
  })
})

describe("Multithread.firstSuccess", () => {
  it("settles with the first success after earlier failures", async () => {
    const exit = await run(
      Multithread.firstSuccess([
        sleep({ label: "fails", ms: 5, fail: true }),
        sleep({ label: "wins", ms: 20, fail: false }),
        sleep({ label: "slow", ms: 200, fail: false }),
      ]),
    )

    expect(exit).toEqual({ _tag: "Ok", value: "wins" })
  })

  it("fails with AllFailedError holding errors in input order", async () => {
    const exit = await run(
      Multithread.firstSuccess([sleep({ label: "a", ms: 20, fail: true }), sleep({ label: "b", ms: 5, fail: true })]),
    )

    expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "MultithreadAllFailedError", errors: ["a", "b"] } })
  })
})
