import { afterEach, describe, expect, it, vi } from "vitest"

import { Data } from "../../data/index.ts"
import { Duration } from "../../duration/index.ts"
import { pipe } from "../../functions/index.ts"
import { Fx } from "../../fx/index.ts"
import { Log } from "../../log/index.ts"
import { Provide } from "../../provide/index.ts"
import { Schedule } from "../../schedule/index.ts"
import { Schema } from "../../schema/index.ts"
import { Stream } from "../../stream/index.ts"
import { Trace } from "../../trace/index.ts"
import { Worker } from "../index.ts"

class OddNumber extends Data.TaggedError("OddNumber")<{ readonly value: number }> {}
const OddNumberSchema = Schema.error(OddNumber, { value: Schema.number() })

const runInline = <A, E>(fx: Fx.Fx<A, E, Worker.PoolKey>) =>
  Fx.runPromise(Provide.layers(Worker.inlinePool({ maxWorkers: 2 }))(fx))

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("Worker.inlinePool", () => {
  it("runs inline tasks with structuredClone, transfer detachment, and error/output schemas", async () => {
    const Positive = Schema.pipe(Schema.number(), Schema.min(1), Schema.brand("Positive"))

    const half = Worker.fn((n: number, ctx) => (n % 2 === 0 ? n / 2 : ctx.fail({ _tag: "OddNumber", value: n })), {
      error: OddNumberSchema,
      output: Positive,
    })

    const okExit = await runInline(half(8))
    expect(okExit).toEqual({ _tag: "Ok", value: 4 })

    const errExit = await runInline(half(3))
    expect(errExit._tag).toBe("Err")
    expect(errExit._tag === "Err" && errExit.error instanceof OddNumber).toBe(true)
    expect(errExit).toMatchObject({ _tag: "Err", error: { _tag: "OddNumber", value: 3 } })

    const decodeErr = await runInline(half(0))
    expect(decodeErr).toMatchObject({ _tag: "Err", error: { _tag: "WorkerError", reason: "decode" } })
  })

  it("detaches transferred buffers in both directions when clone is true", async () => {
    const invert = Worker.fn((job: { readonly pixels: Uint8Array; readonly offset: number }, ctx) => {
      for (let i = 0; i < job.pixels.length; i += 1) {
        job.pixels[i] = (job.pixels[i]! + job.offset) % 256
      }
      return ctx.transfer(job.pixels)
    })

    const pixels = new Uint8Array([1, 2, 3])
    const exit = await runInline(invert(Worker.transfer({ pixels, offset: 10 }, [pixels])))

    expect(pixels.byteLength).toBe(0)
    expect(exit).toEqual({ _tag: "Ok", value: new Uint8Array([11, 12, 13]) })
  })

  it("catches accidental outer closures when isolate is true and allows them when isolate is false", async () => {
    const secret = 42
    const leaky = Worker.fn(() => secret)

    const isolatedExit = await runInline(leaky())
    expect(isolatedExit).toMatchObject({ _tag: "Err", error: { _tag: "WorkerError", reason: "thrown" } })

    const directExit = await Fx.runPromise(Provide.layers(Worker.inlinePool({ isolate: false }))(leaky()))
    expect(directExit).toEqual({ _tag: "Ok", value: 42 })
  })

  it("propagates runtime snapshot, retries cleanly, and supports Stream.mapFx", async () => {
    const readMeta = Worker.fn((_: void, ctx) => ({
      fiberId: ctx.runtime.fiberId,
      requestId: ctx.runtime.logFields["requestId"],
      traceId: ctx.runtime.trace?.traceId,
    }))

    const tracer = Trace.memory()
    const metaExit = await runInline(
      Provide.layers(Trace.layer(tracer))(
        Provide.layers(Log.layer({ log: () => undefined }))(
          Log.withFields({ requestId: "req-42" })(Trace.span("outer", readMeta())),
        ),
      ),
    )

    expect(metaExit).toMatchObject({
      _tag: "Ok",
      value: {
        fiberId: expect.any(Number),
        requestId: "req-42",
        traceId: expect.any(String),
      },
    })

    let attempts = 0
    const flaky = Worker.fn(
      (_: void, ctx) => {
        attempts += 1
        return attempts < 3 ? ctx.fail({ _tag: "OddNumber", value: attempts }) : "ok"
      },
      { error: OddNumberSchema },
    )
    const retryExit = await Fx.runPromise(
      Provide.layers(Worker.inlinePool({ isolate: false }))(Fx.retry(flaky(), Schedule.retries(3))),
    )
    expect(retryExit).toEqual({ _tag: "Ok", value: "ok" })

    const square = Worker.fn((n: number) => n * n)
    const streamed = await runInline(
      pipe(Stream.fromIterable([1, 2, 3, 4]), Stream.mapFx(square, { concurrency: 2 }), Stream.runCollect),
    )
    expect(streamed).toEqual({ _tag: "Ok", value: [1, 4, 9, 16] })
  })

  it("rejects transferring a SharedArrayBuffer", async () => {
    const view = new Int32Array(new SharedArrayBuffer(4))
    const touch = Worker.fn((arr: Int32Array) => arr.length)

    const exit = await runInline(touch(Worker.transfer(view)))
    expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "WorkerError", reason: "clone" } })
  })

  it("aborts ctx.signal when the calling fiber is interrupted", async () => {
    let sawAbort = false
    const wait = Worker.fn(
      (_: void, ctx) =>
        new Promise<string>((resolve) => {
          ctx.signal.addEventListener("abort", () => {
            sawAbort = true
            resolve("aborted")
          })
        }),
    )

    const exit = await Fx.runPromise(
      Provide.layers(Worker.inlinePool({ isolate: false }))(
        Fx.gen(function* () {
          const fiber = yield* Fx.fork(wait())
          yield* Fx.sleep(Duration.millis(5))
          return yield* Fx.promise(() => fiber.interrupt())
        }),
      ),
    )

    expect(exit).toMatchObject({ _tag: "Ok", value: { _tag: "Interrupted" } })
    expect(sawAbort).toBe(true)
  })
})

describe("Worker.webPool", () => {
  it("fails with UnavailableError when global Worker is missing", async () => {
    vi.stubGlobal("Worker", undefined)
    const double = Worker.fn((n: number) => n * 2)

    const exit = await Fx.runPromise(Provide.layers(Worker.webPool({ maxWorkers: 2 }))(double(21)))
    expect(exit).toMatchObject({
      _tag: "Err",
      error: { _tag: "WorkerUnavailableError", missing: "Worker" },
    })
  })
})
