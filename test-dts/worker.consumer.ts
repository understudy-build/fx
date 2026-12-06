import { Data, Fx, Provide, Schema, Stream } from "@understudy-build/fx"
import { Worker } from "@understudy-build/fx/worker"
import { NodeWorker } from "@understudy-build/fx/worker/node"

class BadInput extends Data.TaggedError("BadInput")<{ readonly reason: string }> {}
const BadInputSchema = Schema.error(BadInput, { reason: Schema.string() })

const double = Worker.fn((n: number) => n * 2)
export const runDouble = Fx.runPromise(Provide.layers(NodeWorker.pool({ maxWorkers: 2 }))(double(21)))

const Demo = Worker.define("@consumer/Demo", {
  echo: Worker.call({
    input: Worker.clone<Uint8Array>(),
    output: Worker.clone<Uint8Array>(),
    error: BadInputSchema,
  }),
  ticks: Worker.stream({
    chunk: Schema.number(),
    error: BadInputSchema,
  }),
})

export const useDemo = Fx.gen(function* () {
  const demo = yield* Demo
  const bytes = yield* demo.echo(Worker.transfer(new Uint8Array([1, 2])))
  const list = yield* Stream.runCollect(demo.ticks())
  return { bytes, list }
})
