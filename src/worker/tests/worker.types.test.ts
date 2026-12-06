import { expectTypeOf, it } from "vitest"

import { Data } from "../../data/index.ts"
import { Fx } from "../../fx/index.ts"
import type { Layer } from "../../layer/layer.types.ts"
import { Schema } from "../../schema/index.ts"
import type { Stream } from "../../stream/stream.types.ts"
import { Worker } from "../index.ts"
import { NodeWorker } from "../node/index.ts"

class OddError extends Data.TaggedError("OddError")<{ readonly value: number }> {}
const OddErrorSchema = Schema.error(OddError, { value: Schema.number() })

it("types inline Worker.fn with optional error and output schemas", () => {
  const double = Worker.fn((n: number) => n * 2)
  expectTypeOf(double).toEqualTypeOf<(input: number) => Fx.Fx<number, Worker.WorkerError, Worker.PoolKey>>()

  const roll = Worker.fn(() => 4)
  expectTypeOf(roll()).toEqualTypeOf<Fx.Fx<number, Worker.WorkerError, Worker.PoolKey>>()

  const half = Worker.fn((n: number, ctx) => (n % 2 === 0 ? n / 2 : ctx.fail({ _tag: "OddError", value: n })), {
    error: OddErrorSchema,
  })
  expectTypeOf(half(2)).toEqualTypeOf<Fx.Fx<number, OddError | Worker.WorkerError, Worker.PoolKey>>()

  const Positive = Schema.pipe(Schema.number(), Schema.brand("Positive"))
  const parsePos = Worker.fn((n: number) => n, { output: Positive })
  expectTypeOf(parsePos(1)).toEqualTypeOf<Fx.Fx<Schema.Type<typeof Positive>, Worker.WorkerError, Worker.PoolKey>>()
})

it("forbids ctx.fail without an error schema", () => {
  Worker.fn((_: number, ctx) => {
    expectTypeOf(ctx.fail).parameter(0).toBeNever()
    // @ts-expect-error -- no error schema, so ctx.fail cannot be called
    return ctx.fail("boom")
  })
})

it("accepts Worker.transfer for buffers and objects, rejecting primitives", () => {
  const sum = Worker.fn((bytes: Uint8Array) => bytes.length)
  const invert = Worker.fn((job: { readonly pixels: Uint8Array; readonly width: number }) => job.width)
  const double = Worker.fn((n: number) => n * 2)

  expectTypeOf(sum).parameter(0).toEqualTypeOf<Uint8Array | Worker.Transfer<Uint8Array>>()
  expectTypeOf(double).parameter(0).toEqualTypeOf<number>()
  sum(Worker.transfer(new Uint8Array(1)))
  invert(Worker.transfer({ pixels: new Uint8Array(4), width: 2 }, [new Uint8Array(4)]))
  // @ts-expect-error -- primitives cannot be transferred
  double(Worker.transfer(1))
  // @ts-expect-error -- primitives cannot accept Transfer<number>
  double(Worker.transfer({ a: 1 }, []))
})

it("types NodeWorker.pool, Worker.webPool, and Worker.inlinePool layers", () => {
  expectTypeOf(NodeWorker.pool()).toEqualTypeOf<Layer<Worker.PoolKey, Worker.WorkerError>>()
  expectTypeOf(Worker.webPool()).toEqualTypeOf<Layer<Worker.PoolKey, Worker.UnavailableError | Worker.WorkerError>>()
  expectTypeOf(Worker.inlinePool()).toEqualTypeOf<Layer<Worker.PoolKey>>()
})

it("types Worker.define contracts with call, stream, clone, and Schema codecs", () => {
  const RowSchema = Schema.object({ id: Schema.number(), label: Schema.string() })
  type Row = Schema.Type<typeof RowSchema>

  const Demo = Worker.define("@test/Demo", {
    resize: Worker.call({
      input: Worker.clone<{ readonly bytes: Uint8Array; readonly width: number }>(),
      output: Worker.clone<Uint8Array>(),
      error: OddErrorSchema,
    }),
    ping: Worker.call({ output: Schema.boolean() }),
    rows: Worker.stream({
      input: Worker.clone<Uint8Array>(),
      chunk: RowSchema,
      error: OddErrorSchema,
    }),
  })

  const useDemo = Fx.gen(function* () {
    const demo = yield* Demo
    const resized = yield* demo.resize(Worker.transfer({ bytes: new Uint8Array(2), width: 10 }, [new Uint8Array(2)]))
    const ok = yield* demo.ping()
    const stream = demo.rows(new Uint8Array(2))
    expectTypeOf(resized).toEqualTypeOf<Uint8Array>()
    expectTypeOf(ok).toEqualTypeOf<boolean>()
    expectTypeOf(stream).toEqualTypeOf<Stream<Row, OddError | Worker.WorkerError>>()
    return { resized, ok }
  })

  expectTypeOf<Fx.ValueOf<typeof useDemo>>().toEqualTypeOf<{ resized: Uint8Array; ok: boolean }>()
  expectTypeOf<Fx.ErrorOf<typeof useDemo>["_tag"]>().toEqualTypeOf<"OddError" | "WorkerError">()
  expectTypeOf<Fx.RequirementsOf<typeof useDemo>>().toEqualTypeOf<"@test/Demo">()
})
