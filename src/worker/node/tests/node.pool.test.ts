import { describe, expect, it, vi } from "vitest"

import { Data } from "../../../data/index.ts"
import { Duration } from "../../../duration/index.ts"
import { pipe } from "../../../functions/index.ts"
import { Fx } from "../../../fx/index.ts"
import { Log } from "../../../log/index.ts"
import { Provide } from "../../../provide/index.ts"
import { Runtime } from "../../../runtime/index.ts"
import { Schedule } from "../../../schedule/index.ts"
import { Schema } from "../../../schema/index.ts"
import { Stream } from "../../../stream/index.ts"
import { Worker } from "../../index.ts"
import { NodeWorker } from "../index.ts"

class OddError extends Data.TaggedError("OddError")<{ readonly value: number }> {}
const OddErrorSchema = Schema.error(OddError, { value: Schema.number() })

const runPooled = <A, E>(fx: Fx.Fx<A, E, Worker.PoolKey>, maxWorkers = 2) =>
  Fx.runPromise(Provide.layers(NodeWorker.pool({ maxWorkers }))(fx))

const shared = (): Int32Array<SharedArrayBuffer> => new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))

describe("NodeWorker.pool", () => {
  it("runs inline tasks in a real Node worker thread and caches compiled functions", async () => {
    const check = Worker.fn((n: number) => {
      const wt = process.getBuiltinModule("node:worker_threads") as { isMainThread: boolean; threadId: number }
      return { isMainThread: wt.isMainThread, threadId: wt.threadId, doubled: n * 2 }
    })

    const exit = await runPooled(
      Fx.gen(function* () {
        const first = yield* check(10)
        const second = yield* check(21)
        return [first, second]
      }),
      1,
    )

    expect(exit).toMatchObject({
      _tag: "Ok",
      value: [
        { isMainThread: false, doubled: 20 },
        { isMainThread: false, doubled: 42 },
      ],
    })
    const values = exit._tag === "Ok" ? exit.value : []
    expect(values[0]?.threadId).toBe(values[1]?.threadId)
    expect(values[0]?.threadId).toBeGreaterThan(0)
  })

  it("isolates concurrent pools with different maxWorkers without conflict", async () => {
    const double = Worker.fn((n: number) => n * 2)

    const exit = await Fx.runPromise(
      Provide.layers(NodeWorker.pool({ maxWorkers: 2 }))(
        Fx.gen(function* () {
          const outerSize = (yield* Worker.Pool).maxWorkers
          const inner = yield* Provide.layers(NodeWorker.pool({ maxWorkers: 3 }))(
            Fx.gen(function* () {
              return { innerSize: (yield* Worker.Pool).maxWorkers, value: yield* double(10) }
            }),
          )
          const outer = yield* double(5)
          return { outerSize, inner, outer }
        }),
      ),
    )

    expect(exit).toEqual({
      _tag: "Ok",
      value: { outerSize: 2, inner: { innerSize: 3, value: 20 }, outer: 10 },
    })
  })

  it("transfers buffers in both directions (top-level and nested)", async () => {
    const invert = Worker.fn((job: { readonly pixels: Uint8Array; readonly delta: number }, ctx) => {
      for (let i = 0; i < job.pixels.length; i += 1) job.pixels[i] = (job.pixels[i]! + job.delta) % 256
      return ctx.transfer(job.pixels)
    })

    const pixels = new Uint8Array([10, 20, 30])
    const exit = await runPooled(invert(Worker.transfer({ pixels, delta: 5 }, [pixels])))

    expect(pixels.byteLength).toBe(0)
    expect(exit).toEqual({ _tag: "Ok", value: new Uint8Array([15, 25, 35]) })
  })

  it("decodes ctx.fail through Schema.error into Data.TaggedError instances and supports Fx.retry", async () => {
    const attempts = shared()
    const flaky = Worker.fn(
      (counter: Int32Array<SharedArrayBuffer>, ctx) => {
        const count = Atomics.add(counter, 0, 1) + 1
        return count < 3 ? ctx.fail({ _tag: "OddError", value: count }) : "done"
      },
      { error: OddErrorSchema },
    )

    const singleFail = await runPooled(flaky(shared()))
    expect(singleFail._tag === "Err" && singleFail.error instanceof OddError).toBe(true)

    const retried = await runPooled(Fx.retry(flaky(attempts), Schedule.retries(3)))
    expect(retried).toEqual({ _tag: "Ok", value: "done" })
    expect(Atomics.load(attempts, 0)).toBe(3)
  })

  it("supports cooperative cancellation via both ctx.cancelled() and ctx.signal", async () => {
    const flag = shared()
    const waitCancel = Worker.fn(async (cells: Int32Array<SharedArrayBuffer>, ctx) => {
      Atomics.store(cells, 0, 1)
      await new Promise<void>((resolve) => {
        if (ctx.cancelled()) {
          resolve()
          return
        }
        ctx.signal.addEventListener("abort", () => resolve(), { once: true })
      })
      Atomics.store(cells, 0, 2)
      return "stopped"
    })

    const exit = await runPooled(
      Fx.gen(function* () {
        const fiber = yield* Fx.fork(waitCancel(flag))
        yield* Fx.promise(() =>
          vi.waitFor(() => {
            expect(Atomics.load(flag, 0)).toBe(1)
          }),
        )
        const interrupted = yield* Fx.promise(() => fiber.interrupt())
        yield* Fx.promise(() =>
          vi.waitFor(() => {
            expect(Atomics.load(flag, 0)).toBe(2)
          }),
        )
        return interrupted._tag
      }),
      1,
    )

    expect(exit).toEqual({ _tag: "Ok", value: "Interrupted" })
  })

  it("terminates stuck synchronous loops with onInterrupt: terminate and replaces the worker", async () => {
    const started = shared()
    const spinForever = Worker.fn(
      (cells: Int32Array<SharedArrayBuffer>) => {
        Atomics.store(cells, 0, 1)
        // Tight synchronous loop that ignores cancellation completely.
        while (Atomics.load(cells, 0) !== 999) {
          // spin
        }
        return "unreachable"
      },
      { onInterrupt: "terminate" },
    )
    const add = Worker.fn((n: number) => n + 1)

    const exit = await runPooled(
      Fx.gen(function* () {
        const fiber = yield* Fx.fork(spinForever(started))
        yield* Fx.promise(() =>
          vi.waitFor(() => {
            expect(Atomics.load(started, 0)).toBe(1)
          }),
        )
        const interrupted = yield* Fx.promise(() => fiber.interrupt())
        // The single-worker pool must respawn a healthy worker for the next task.
        const next = yield* add(41)
        return { interrupted: interrupted._tag, next }
      }),
      1,
    )

    expect(exit).toEqual({ _tag: "Ok", value: { interrupted: "Interrupted", next: 42 } })
  })

  it("recovers when a worker crashes unexpectedly", async () => {
    const crash = Worker.fn(() => {
      process.exit(1)
    })
    const okTask = Worker.fn((n: number) => n * 3)

    const exit = await runPooled(
      Fx.gen(function* () {
        const failed = yield* Fx.exit(crash())
        const recovered = yield* okTask(7)
        return { failed, recovered }
      }),
      1,
    )

    expect(exit).toMatchObject({
      _tag: "Ok",
      value: {
        failed: { _tag: "Err", error: { _tag: "WorkerError", reason: "crashed" } },
        recovered: 21,
      },
    })
  })

  it("runs Worker.map in input order and composes Worker.fn with Stream.mapFx", async () => {
    const delayedDouble = Worker.fn(async (ms: number) => {
      await new Promise((resolve) => setTimeout(resolve, ms))
      return ms * 2
    })

    const exit = await runPooled(
      Fx.gen(function* () {
        const mapped = yield* Worker.map([30, 5, 15], async (ms: number) => {
          await new Promise((resolve) => setTimeout(resolve, ms))
          return ms * 2
        })
        const streamed = yield* pipe(
          Stream.fromIterable([20, 5, 10]),
          Stream.mapFx(delayedDouble, { concurrency: 2 }),
          Stream.runCollect,
        )
        return { mapped, streamed }
      }),
      2,
    )

    expect(exit).toEqual({ _tag: "Ok", value: { mapped: [60, 10, 30], streamed: [40, 10, 20] } })
  })

  it("passes runtime snapshot (fiberId and logFields) to the worker", async () => {
    const read = Worker.fn((_: void, ctx) => ({
      fiberId: ctx.runtime.fiberId,
      requestId: ctx.runtime.logFields["requestId"],
    }))

    const exit = await runPooled(
      Provide.layers(Log.layer({ log: () => undefined }))(Log.withFields({ requestId: "req-1" })(read())),
    )

    expect(exit).toMatchObject({ _tag: "Ok", value: { fiberId: expect.any(Number), requestId: "req-1" } })
  })

  it("supports minWorkers warmup, idleTimeout eviction, and graceful drain on Runtime.close", async () => {
    const opened = await Runtime.open(
      NodeWorker.pool({ maxWorkers: 2, minWorkers: 1, idleTimeout: Duration.millis(40), drain: "2 seconds" }),
    )
    expect(opened._tag).toBe("Ok")
    if (opened._tag !== "Ok") return
    const runtime = opened.value

    const initialStats = await runtime.runPromise(
      Fx.gen(function* () {
        return yield* (yield* Worker.Pool).stats
      }),
    )
    expect(initialStats).toEqual({ _tag: "Ok", value: { active: 0, idle: 1, queued: 0, maxWorkers: 2 } })

    const slow = Worker.fn(async (ms: number) => {
      await new Promise((resolve) => setTimeout(resolve, ms))
      return "finished"
    })
    const started = new Int32Array(new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT))
    const notifyAndWait = Worker.fn((cells: Int32Array<SharedArrayBuffer>) => {
      Atomics.store(cells, 0, 1)
      Atomics.wait(cells, 1, 0, 5000)
      Atomics.store(cells, 0, 2)
      return "drained"
    })

    // Trigger a 2nd worker, then wait for idleTimeout to evict down to minWorkers (1).
    await runtime.runPromise(
      Worker.map([10, 10], async (ms: number) => {
        await new Promise((resolve) => setTimeout(resolve, ms))
        return ms
      }),
    )
    await vi.waitFor(async () => {
      const stats = await runtime.runPromise(
        Fx.gen(function* () {
          return yield* (yield* Worker.Pool).stats
        }),
      )
      expect(stats).toEqual({ _tag: "Ok", value: { active: 0, idle: 1, queued: 0, maxWorkers: 2 } })
    })

    // Start a task and close the runtime; the pool's own drain waits for the in-flight task to finish.
    const inflight = runtime.runFork(notifyAndWait(started))
    await vi.waitFor(() => {
      expect(Atomics.load(started, 0)).toBe(1)
    })
    const closePromise = runtime.close({ drain: Duration.millis(100) })
    Atomics.store(started, 1, 1)
    Atomics.notify(started, 1)
    const result = await inflight.await()
    await closePromise

    expect(result).toEqual({ _tag: "Ok", value: "drained" })
    expect(Atomics.load(started, 0)).toBe(2)

    // Subsequent calls after close settle cleanly.
    expect((await runtime.runPromise(slow(1)))._tag).toBe("Interrupted")
  })
})
