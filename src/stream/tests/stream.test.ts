import { describe, expect, it } from "vitest"

import { Data } from "../../data/index.ts"
import { Duration } from "../../duration/index.ts"
import { pipe } from "../../functions/index.ts"
import { Fx } from "../../fx/index.ts"
import { Option } from "../../option/index.ts"
import { Provide } from "../../provide/index.ts"
import { Service } from "../../service/index.ts"
import { Stream } from "../index.ts"

class StreamFailed extends Data.TaggedError("StreamFailed")<{ readonly reason: string }> {}

describe("Stream basics", () => {
  it("runs synchronous pipelines with Fx.runSync", () => {
    const exit = Fx.runSync(
      pipe(
        Stream.fromIterable([1, 2, 3, 4, 5]),
        Stream.filter((n) => n % 2 === 0),
        Stream.map((n) => n * 10),
        Stream.runCollect,
      ),
    )

    expect(exit).toEqual({ _tag: "Ok", value: [20, 40] })
  })

  it("supports empty, of, runFold, runDrain, and runForEach", () => {
    expect(Fx.runSync(Stream.runCollect(Stream.empty))).toEqual({ _tag: "Ok", value: [] })
    expect(Fx.runSync(Stream.runFold(Stream.of(1, 2, 3), 0, (acc, n) => acc + n))).toEqual({ _tag: "Ok", value: 6 })

    const seen: Array<number> = []
    const exit = Fx.runSync(
      Stream.runForEach(Stream.of(10, 20), (n) =>
        Fx.sync(() => {
          seen.push(n)
        }),
      ),
    )
    expect(exit).toEqual({ _tag: "Ok", value: undefined })
    expect(seen).toEqual([10, 20])
  })

  it("closes generator iterators on Stream.take without over-pulling", () => {
    let pulled = 0
    let closed = false
    function* numbers() {
      try {
        while (true) {
          pulled += 1
          yield pulled
        }
      } finally {
        closed = true
      }
    }

    const exit = Fx.runSync(pipe(Stream.fromIterable(numbers()), Stream.take(3), Stream.runCollect))

    expect(exit).toEqual({ _tag: "Ok", value: [1, 2, 3] })
    expect(pulled).toBe(3)
    expect(closed).toBe(true)
  })

  it("does not open upstream for Stream.take(0)", () => {
    let opened = false
    const source = Stream.unfold(0, () =>
      Fx.sync(() => {
        opened = true
        return Option.none()
      }),
    )

    expect(Fx.runSync(pipe(source, Stream.take(0), Stream.runCollect))).toEqual({ _tag: "Ok", value: [] })
    expect(opened).toBe(false)
  })
})

describe("Stream resources and sources", () => {
  it("releases acquireRelease and ensuring finalizers on early take and failure", () => {
    const events: Array<string> = []
    const scoped = pipe(
      Stream.acquireRelease(
        Fx.sync(() => {
          events.push("acquire")
          return "handle"
        }),
        () =>
          Fx.sync(() => {
            events.push("release")
          }),
      ),
      Stream.flatMap(() => Stream.of(1, 2, 3)),
      Stream.ensuring(() =>
        Fx.sync(() => {
          events.push("ensuring")
        }),
      ),
      Stream.take(1),
    )

    expect(Fx.runSync(Stream.runCollect(scoped))).toEqual({ _tag: "Ok", value: [1] })
    expect(events).toEqual(["acquire", "release", "ensuring"])
  })

  it("reads from AsyncIterable and maps rejections via onError", async () => {
    let closed = false
    async function* gen() {
      try {
        yield 1
        yield 2
        throw new Error("boom")
      } finally {
        closed = true
      }
    }

    const exit = await Fx.runPromise(
      Stream.runCollect(Stream.fromAsyncIterable(gen(), (cause) => new StreamFailed({ reason: String(cause) }))),
    )

    expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "StreamFailed" } })
    expect(closed).toBe(true)
  })

  it("reads from ReadableStream and cancels the reader on early take", async () => {
    let cancelled = false
    let count = 0
    const readable = new ReadableStream<number>({
      pull(controller) {
        count += 1
        controller.enqueue(count)
      },
      cancel() {
        cancelled = true
      },
    })

    const exit = await Fx.runPromise(pipe(Stream.fromReadableStream(readable), Stream.take(2), Stream.runCollect))

    expect(exit).toEqual({ _tag: "Ok", value: [1, 2] })
    expect(cancelled).toBe(true)
  })

  it("supports Stream.async with credit-based onDemand, error draining, and abort cleanup", async () => {
    const demands: Array<number> = []
    let cleanedUp = false

    const stream = Stream.async<number, StreamFailed>(
      (emit) => {
        emit.onDemand((credits) => {
          demands.push(credits)
        })
        emit.chunk([1, 2])
        emit.single(3)
        emit.fail(new StreamFailed({ reason: "after-items" }))
        return () => {
          cleanedUp = true
        }
      },
      { bufferSize: 4 },
    )

    const seen: Array<number> = []
    const exit = await Fx.runPromise(
      Stream.runForEach(stream, (n) =>
        Fx.sync(() => {
          seen.push(n)
        }),
      ),
    )

    expect(seen).toEqual([1, 2, 3])
    expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "StreamFailed", reason: "after-items" } })
    expect(demands).toEqual([4, 2, 1])
    expect(cleanedUp).toBe(true)
  })
})

describe("Stream concurrency", () => {
  it("preserves input order in Stream.mapFx with bounded concurrency and pull backpressure", async () => {
    let pulled = 0
    let active = 0
    let maxActive = 0
    function* infinite() {
      while (true) {
        pulled += 1
        yield pulled
      }
    }

    const exit = await Fx.runPromise(
      pipe(
        Stream.fromIterable(infinite()),
        Stream.mapFx(
          (n) =>
            Fx.gen(function* () {
              active += 1
              maxActive = Math.max(maxActive, active)
              try {
                yield* Fx.sleep(Duration.millis(n % 2 === 0 ? 5 : 20))
                return n * 10
              } finally {
                active -= 1
              }
            }),
          { concurrency: 3 },
        ),
        Stream.take(5),
        Stream.runCollect,
      ),
    )

    expect(exit).toEqual({ _tag: "Ok", value: [10, 20, 30, 40, 50] })
    expect(maxActive).toBeLessThanOrEqual(3)
    expect(pulled).toBeLessThanOrEqual(8)
  })

  it("fails fast in Stream.mapFx and interrupts remaining in-flight fibers", async () => {
    let slowInterrupted = false
    const exit = await Fx.runPromise(
      pipe(
        Stream.of(1, 2, 3),
        Stream.mapFx(
          (n) =>
            n === 2
              ? Fx.gen(function* () {
                  yield* Fx.sleep(Duration.millis(5))
                  return yield* new StreamFailed({ reason: "two" })
                })
              : Fx.ensuring(Fx.sleep(Duration.millis(200)), () =>
                  Fx.sync(() => {
                    if (n === 1) slowInterrupted = true
                  }),
                ),
          { concurrency: 3 },
        ),
        Stream.runCollect,
      ),
    )

    expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "StreamFailed", reason: "two" } })
    expect(slowInterrupted).toBe(true)
  })

  it("supports concurrent flatMap", async () => {
    const exit = await Fx.runPromise(
      pipe(
        Stream.of(1, 2, 3),
        Stream.flatMap(
          (n) =>
            Stream.unfold(0, (i) =>
              Fx.gen(function* () {
                if (i >= 2) return Option.none()
                yield* Fx.sleep(Duration.millis(5))
                return Option.some([n * 10 + i, i + 1] as const)
              }),
            ),
          { concurrency: 2 },
        ),
        Stream.runCollect,
      ),
    )

    expect(exit._tag).toBe("Ok")
    const sorted = exit._tag === "Ok" ? [...exit.value].toSorted((a, b) => a - b) : []
    expect(sorted).toEqual([10, 11, 20, 21, 30, 31])
  })

  it("bridges to AsyncIterable and closes scope on break", async () => {
    const Multiplier = Service.tag<number>()("Multiplier")
    let closed = false

    const stream = pipe(
      Stream.of(1, 2, 3, 4),
      Stream.ensuring(() =>
        Fx.sync(() => {
          closed = true
        }),
      ),
      Stream.mapFx((n) =>
        Fx.gen(function* () {
          return n * (yield* Multiplier)
        }),
      ),
    )

    const exit = await Fx.runPromise(
      Provide.service(
        Multiplier,
        5,
      )(
        Fx.gen(function* () {
          const iterable = yield* Stream.toAsyncIterable(stream)
          const taken: Array<number> = []
          for (const value of yield* Fx.promise(async () => {
            const out: Array<number> = []
            for await (const item of iterable) {
              out.push(item)
              if (out.length === 2) break
            }
            return out
          })) {
            taken.push(value)
          }
          return taken
        }),
      ),
    )

    expect(exit).toEqual({ _tag: "Ok", value: [5, 10] })
    expect(closed).toBe(true)
  })
})
