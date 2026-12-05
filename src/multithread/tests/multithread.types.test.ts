import { expectTypeOf, it } from "vitest"

import { Fx } from "../../fx/index.ts"
import type { Layer } from "../../layer/layer.types.ts"
import { Schema } from "../../schema/index.ts"
import type { Service } from "../../service/index.ts"
import { Multithread } from "../index.ts"

type PoolKey = Service.Key<typeof Multithread.Pool>

it("types a task from a worker that omits ctx", () => {
  const double = Multithread.fn((n: number) => n * 2)

  expectTypeOf(double).toEqualTypeOf<(input: number) => Fx.Fx<number, Multithread.WorkerError, PoolKey>>()
})

it("calls a task without input when the worker takes none", () => {
  const roll = Multithread.fn(() => 4)

  expectTypeOf(roll()).toEqualTypeOf<Fx.Fx<number, Multithread.WorkerError, PoolKey>>()
})

it("types ctx.fail with the schema input and the error with its output", () => {
  const Odd = Schema.tagged("Odd", { value: Schema.number() })
  const half = Multithread.fn(
    (n: number, ctx) => {
      expectTypeOf(ctx.fail).parameter(0).toEqualTypeOf<{ readonly value: number; readonly _tag: "Odd" }>()
      return n % 2 === 0 ? n / 2 : ctx.fail({ _tag: "Odd", value: n })
    },
    { error: Odd },
  )

  expectTypeOf(half(1)).toEqualTypeOf<Fx.Fx<number, Schema.Type<typeof Odd> | Multithread.WorkerError, PoolKey>>()
})

it("forbids ctx.fail without an error schema", () => {
  Multithread.fn((_: number, ctx) => {
    expectTypeOf(ctx.fail).parameter(0).toBeNever()
    // @ts-expect-error -- no error schema, so the worker cannot fail with data
    return ctx.fail("boom")
  })
})

it("accepts transfer only for transferable inputs", () => {
  const sum = Multithread.fn((bytes: Uint8Array) => bytes.length)
  const double = Multithread.fn((n: number) => n * 2)

  expectTypeOf(sum).parameter(0).toEqualTypeOf<Uint8Array | Multithread.Transfer<Uint8Array>>()
  expectTypeOf(double).parameter(0).toEqualTypeOf<number>()
  sum(Multithread.transfer(new Uint8Array(1)))
  // @ts-expect-error -- a number has no memory to transfer
  double(Multithread.transfer(1))
})

it("requires the pool service before running", () => {
  const double = Multithread.fn((n: number) => n * 2)

  expectTypeOf(double(1)).toEqualTypeOf<Fx.Fx<number, Multithread.WorkerError, PoolKey>>()
  // @ts-expect-error -- the pool layer is missing
  void Fx.runPromise(double(1))
})

it("collects map results with the worker's errors", () => {
  const squares = Multithread.map([1, 2], (n: number) => n * n, { concurrency: 2 })

  expectTypeOf(squares).toEqualTypeOf<Fx.Fx<ReadonlyArray<number>, Multithread.WorkerError, PoolKey>>()
})

it("unions race values and errors and rejects an empty race", () => {
  const one = Multithread.fn(() => 1 as const)
  const two = Multithread.fn(() => "two" as const)

  expectTypeOf(Multithread.race([one(), two()])).toEqualTypeOf<Fx.Fx<1 | "two", Multithread.WorkerError, PoolKey>>()
  // @ts-expect-error -- a race needs at least one effect
  Multithread.race([])
})

it("wraps firstSuccess errors in AllFailedError", () => {
  const one = Multithread.fn(() => 1 as const)

  expectTypeOf(Multithread.firstSuccess([one(), one()])).toEqualTypeOf<
    Fx.Fx<1, Multithread.AllFailedError<Multithread.WorkerError>, PoolKey>
  >()
})

it("types the layer with the pool service and its failures", () => {
  expectTypeOf(Multithread.layer({ maxWorkers: 2 })).toEqualTypeOf<
    Layer<PoolKey, Multithread.UnavailableError | Multithread.PoolError | Multithread.ConflictError>
  >()
})
