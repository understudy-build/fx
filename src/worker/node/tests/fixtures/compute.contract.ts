import { Data } from "../../../../data/index.ts"
import { Schema } from "../../../../schema/index.ts"
import { Worker } from "../../../index.ts"

export class InvalidFactor extends Data.TaggedError("InvalidFactor")<{ readonly factor: number }> {}

const InvalidFactorSchema = Schema.error(InvalidFactor, { factor: Schema.number() })

const WorkerInfoSchema = Schema.object({
  isMainThread: Schema.boolean(),
  threadId: Schema.number(),
  initCount: Schema.number(),
  requestId: Schema.nullable(Schema.string()),
  traceId: Schema.nullable(Schema.string()),
})

export const ComputeWorker = Worker.define("@test/ComputeWorker", {
  scale: Worker.call({
    input: Worker.clone<{ readonly bytes: Uint8Array; readonly factor: number }>(),
    output: Worker.clone<Uint8Array>(),
    error: InvalidFactorSchema,
  }),
  info: Worker.call({
    output: WorkerInfoSchema,
  }),
  attachShutdownFlag: Worker.call({
    input: Worker.clone<Int32Array<SharedArrayBuffer>>(),
    output: Schema.boolean(),
  }),
  range: Worker.stream({
    input: Worker.clone<{
      readonly count: number
      readonly failAt?: number
      readonly closedFlag?: Int32Array<SharedArrayBuffer>
      readonly producedFlag?: Int32Array<SharedArrayBuffer>
    }>(),
    chunk: Schema.number(),
    error: InvalidFactorSchema,
    highWaterMark: 2,
  }),
})
