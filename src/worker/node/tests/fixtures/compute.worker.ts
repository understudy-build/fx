import { isMainThread, threadId } from "node:worker_threads"

import { Duration } from "../../../../duration/index.ts"
import { pipe } from "../../../../functions/index.ts"
import { getRuntimeState } from "../../../../fx/fx.runtime.ts"
import { Fx } from "../../../../fx/index.ts"
import { Layer } from "../../../../layer/index.ts"
import { Option } from "../../../../option/index.ts"
import { Service } from "../../../../service/index.ts"
import { Stream } from "../../../../stream/index.ts"
import { Worker } from "../../../index.ts"
import { NodeWorker } from "../../index.ts"
import { ComputeWorker, InvalidFactor } from "./compute.contract.ts"

type WorkerState = {
  readonly initCount: number
  setShutdownFlag: (flag: Int32Array<SharedArrayBuffer>) => void
}

const WorkerStateTag = Service.tag<WorkerState>()("@test/WorkerState")

let initCounter = 0

const WorkerStateService = Layer.fx(
  WorkerStateTag,
  Fx.acquireRelease(
    Fx.sync(() => {
      initCounter += 1
      let shutdownFlag: Int32Array<SharedArrayBuffer> | undefined
      return {
        initCount: initCounter,
        setShutdownFlag: (flag: Int32Array<SharedArrayBuffer>) => {
          shutdownFlag = flag
        },
        notifyShutdown: () => {
          if (shutdownFlag !== undefined) Atomics.store(shutdownFlag, 0, 1)
        },
      }
    }),
    (entry) =>
      Fx.sync(() => {
        entry.notifyShutdown()
      }),
  ),
)

export const computeHandlers = {
  scale: ({ bytes, factor }: { readonly bytes: Uint8Array; readonly factor: number }) =>
    Fx.gen(function* () {
      if (factor <= 0) return yield* new InvalidFactor({ factor })
      const out = new Uint8Array(bytes.length)
      for (let i = 0; i < bytes.length; i += 1) {
        out[i] = (bytes[i]! * factor) % 256
      }
      return Worker.transfer(out)
    }),

  info: () =>
    Fx.gen(function* () {
      const state = yield* WorkerStateTag
      const runtime = yield* getRuntimeState()
      const requestId = runtime.log.fields["requestId"]
      return {
        isMainThread,
        threadId,
        initCount: state.initCount,
        requestId: typeof requestId === "string" ? requestId : null,
        traceId: runtime.trace.current?.context.traceId ?? null,
      }
    }),

  attachShutdownFlag: (flag: Int32Array<SharedArrayBuffer>) =>
    Fx.gen(function* () {
      const state = yield* WorkerStateTag
      state.setShutdownFlag(flag)
      return true
    }),

  range: ({
    count,
    failAt,
    closedFlag,
    producedFlag,
  }: {
    readonly count: number
    readonly failAt?: number
    readonly closedFlag?: Int32Array<SharedArrayBuffer>
    readonly producedFlag?: Int32Array<SharedArrayBuffer>
  }) =>
    pipe(
      Stream.unfold(0, (index) =>
        Fx.gen(function* () {
          if (failAt !== undefined && index === failAt) {
            return yield* new InvalidFactor({ factor: -index })
          }
          if (index >= count) return Option.none()
          yield* Fx.sleep(Duration.millis(2))
          if (producedFlag !== undefined) Atomics.add(producedFlag, 0, 1)
          return Option.some([index, index + 1] as const)
        }),
      ),
      Stream.ensuring(() =>
        Fx.sync(() => {
          if (closedFlag !== undefined) Atomics.store(closedFlag, 0, 1)
        }),
      ),
    ),
}

export const computeModuleOptions = {
  layer: WorkerStateService,
  handlers: computeHandlers,
}

if (!isMainThread) {
  NodeWorker.serve(ComputeWorker, computeModuleOptions)
}
