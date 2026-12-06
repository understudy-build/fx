import { describe, expect, it, vi } from "vitest"

import { pipe } from "../../../functions/index.ts"
import { Fx } from "../../../fx/index.ts"
import { Layer } from "../../../layer/index.ts"
import { Log } from "../../../log/index.ts"
import { Provide } from "../../../provide/index.ts"
import { Runtime } from "../../../runtime/index.ts"
import { Stream } from "../../../stream/index.ts"
import { Trace } from "../../../trace/index.ts"
import { Worker } from "../../index.ts"
import { NodeWorker } from "../index.ts"
import { ComputeWorker, InvalidFactor } from "./fixtures/compute.contract.ts"
import { computeModuleOptions } from "./fixtures/compute.worker.ts"

const workerUrl = new URL("./fixtures/compute.worker.ts", import.meta.url)

const shared = (): Int32Array<SharedArrayBuffer> => new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))

describe("NodeWorker.layer + NodeWorker.serve (module workers)", () => {
  it("runs Fx handlers with Layer setup/teardown, bidirectional transfer, typed errors, and trace/log propagation", async () => {
    const shutdownFlag = shared()
    const opened = await Runtime.open(
      NodeWorker.layer(ComputeWorker, {
        url: workerUrl,
        maxWorkers: 1,
        minWorkers: 1,
        drain: "2 seconds",
      }),
    )
    expect(opened._tag).toBe("Ok")
    if (opened._tag !== "Ok") return
    const runtime = opened.value

    try {
      const tracer = Trace.memory()
      const infoExit = await runtime.runPromise(
        Provide.layers(Trace.layer(tracer))(
          Provide.layers(Log.layer({ log: () => undefined }))(
            Log.withFields({ requestId: "req-99" })(
              Trace.span(
                "http.request",
                Fx.gen(function* () {
                  const compute = yield* ComputeWorker
                  const first = yield* compute.info()
                  const second = yield* compute.info()
                  yield* compute.attachShutdownFlag(shutdownFlag)
                  return { first, second }
                }),
              ),
            ),
          ),
        ),
      )

      expect(infoExit._tag).toBe("Ok")
      const info = infoExit._tag === "Ok" ? infoExit.value : undefined
      expect(info?.first.isMainThread).toBe(false)
      expect(info?.first.threadId).toBeGreaterThan(0)
      // Worker Layer initialized once and reused across both calls on the same worker thread.
      expect(info?.first.initCount).toBe(1)
      expect(info?.second.initCount).toBe(1)
      expect(info?.first.requestId).toBe("req-99")
      expect(info?.first.traceId).toBe(tracer.spans[0]?.context.traceId)

      // Transfer buffer into module worker and receive transferred output buffer back.
      const pixels = new Uint8Array([2, 4, 6])
      const scaled = await runtime.runPromise(
        Fx.gen(function* () {
          const compute = yield* ComputeWorker
          return yield* compute.scale(Worker.transfer({ bytes: pixels, factor: 3 }, [pixels]))
        }),
      )
      expect(pixels.byteLength).toBe(0)
      expect(scaled).toEqual({ _tag: "Ok", value: new Uint8Array([6, 12, 18]) })

      // Typed Data.TaggedError decoded back into an InvalidFactor instance on the main thread.
      const invalid = await runtime.runPromise(
        Fx.gen(function* () {
          const compute = yield* ComputeWorker
          return yield* compute.scale({ bytes: new Uint8Array([1]), factor: 0 })
        }),
      )
      expect(invalid._tag === "Err" && invalid.error instanceof InvalidFactor).toBe(true)
      expect(invalid).toMatchObject({ _tag: "Err", error: { _tag: "InvalidFactor", factor: 0 } })
    } finally {
      await runtime.close()
    }

    // Worker Layer finalizer ran cleanly on pool shutdown before terminate.
    expect(Atomics.load(shutdownFlag, 0)).toBe(1)
  })

  it("streams chunks with credit-based backpressure, cancels worker Scope on Stream.take, and propagates typed errors", async () => {
    const opened = await Runtime.open(NodeWorker.layer(ComputeWorker, { url: workerUrl, maxWorkers: 1 }))
    expect(opened._tag).toBe("Ok")
    if (opened._tag !== "Ok") return
    const runtime = opened.value

    try {
      const closedFlag = shared()
      const producedFlag = shared()

      const taken = await runtime.runPromise(
        Fx.gen(function* () {
          const compute = yield* ComputeWorker
          return yield* pipe(compute.range({ count: 500, closedFlag, producedFlag }), Stream.take(3), Stream.runCollect)
        }),
      )

      expect(taken).toEqual({ _tag: "Ok", value: [0, 1, 2] })
      await vi.waitFor(() => {
        expect(Atomics.load(closedFlag, 0)).toBe(1)
      })
      // Credit window (highWaterMark: 2) prevented the worker from eagerly producing all 500 items.
      expect(Atomics.load(producedFlag, 0)).toBeLessThan(20)

      // Typed failure emitted mid-stream decodes to InvalidFactor on the main thread.
      const failed = await runtime.runPromise(
        Fx.gen(function* () {
          const compute = yield* ComputeWorker
          return yield* Stream.runCollect(compute.range({ count: 10, failAt: 2 }))
        }),
      )
      expect(failed._tag === "Err" && failed.error instanceof InvalidFactor).toBe(true)
      expect(failed).toMatchObject({ _tag: "Err", error: { _tag: "InvalidFactor", factor: -2 } })
    } finally {
      await runtime.close()
    }
  })
})

describe("Worker.inlineLayer and Layer.ok test seams", () => {
  it("runs module worker handlers, Layer, streams, transfers, and error schemas in-process", async () => {
    const shutdownFlag = shared()
    const closedFlag = shared()

    const exit = await Fx.runPromise(
      Provide.layers(Worker.inlineLayer(ComputeWorker, computeModuleOptions))(
        Fx.gen(function* () {
          const compute = yield* ComputeWorker
          yield* compute.attachShutdownFlag(shutdownFlag)
          const bytes = new Uint8Array([3, 5])
          const scaled = yield* compute.scale(Worker.transfer({ bytes, factor: 2 }, [bytes]))
          const taken = yield* pipe(compute.range({ count: 20, closedFlag }), Stream.take(3), Stream.runCollect)
          const bad = yield* Fx.exit(compute.scale({ bytes: new Uint8Array([1]), factor: -1 }))
          return { detached: bytes.byteLength === 0, scaled, taken, bad }
        }),
      ),
    )

    expect(exit._tag).toBe("Ok")
    const result = exit._tag === "Ok" ? exit.value : undefined
    expect(result?.detached).toBe(true)
    expect(result?.scaled).toEqual(new Uint8Array([6, 10]))
    expect(result?.taken).toEqual([0, 1, 2])
    expect(result?.bad._tag === "Err" && result.bad.error instanceof InvalidFactor).toBe(true)
    expect(Atomics.load(shutdownFlag, 0)).toBe(1)
    expect(Atomics.load(closedFlag, 0)).toBe(1)
  })

  it("allows standard Layer.ok stubbing for unit tests", () => {
    const stub = Layer.ok(ComputeWorker, {
      scale: () => Fx.ok(new Uint8Array([99])),
      info: () => Fx.ok({ isMainThread: true, threadId: 0, initCount: 0, requestId: null, traceId: null }),
      attachShutdownFlag: () => Fx.ok(true),
      range: () => Stream.of(10, 20),
    })

    const exit = Fx.runSync(
      Provide.layers(stub)(
        Fx.gen(function* () {
          const compute = yield* ComputeWorker
          return yield* Stream.runCollect(compute.range({ count: 2 }))
        }),
      ),
    )

    expect(exit).toEqual({ _tag: "Ok", value: [10, 20] })
  })
})
