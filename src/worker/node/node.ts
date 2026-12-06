/**
 * Node `worker_threads` pools and module worker hosts for `@understudy-build/fx/worker`.
 *
 * @module
 */
import { availableParallelism } from "node:os"
import { Worker as NodeWorkerThread, parentPort } from "node:worker_threads"

import { makeFx } from "../../fx/fx.make.ts"
import { interruptibleAsync } from "../../fx/fx.runtime.ts"
import { promise as fxPromise } from "../../fx/fx.ts"
import * as Layer from "../../layer/layer.ts"
import type { Layer as LayerType } from "../../layer/layer.types.ts"
import { Tag as ScopeTag } from "../../scope/scope.ts"
import type * as Scope from "../../scope/scope.ts"
import type { WorkerError } from "../worker.errors.ts"
import { PoolTag, buildPoolLayer, createPoolInternal, resolvePoolConfig } from "../worker.pool.ts"
import type { PoolKey } from "../worker.pool.ts"
import { NODE_INLINE_WORKER_SOURCE } from "../worker.protocol.ts"
import { buildModuleService, serveOnPort } from "../worker.serve.ts"
import type { WorkerPort } from "../worker.serve.ts"
import type {
  Driver,
  DriverEntry,
  DriverHandle,
  ModulePoolOptions,
  PoolOptions,
  Procedures,
  ServeOptions,
  WorkerService,
  WorkerTag,
} from "../worker.types.ts"

export type ResourceLimits = {
  readonly maxYoungGenerationSizeMb?: number
  readonly maxOldGenerationSizeMb?: number
  readonly codeRangeSizeMb?: number
  readonly stackSizeMb?: number
}

export type NodeOptions = {
  readonly resourceLimits?: ResourceLimits
  readonly execArgv?: ReadonlyArray<string>
  readonly env?: Record<string, string>
}

export type NodePoolOptions = PoolOptions & NodeOptions
export type NodeModulePoolOptions = ModulePoolOptions & NodeOptions

const createNodeDriver = (nodeOptions?: NodeOptions): Driver => ({
  defaultMaxWorkers: () => Math.max(1, availableParallelism() - 1),
  spawn: (entry: DriverEntry, cancelFlag: Int32Array<SharedArrayBuffer> | undefined): DriverHandle => {
    const shared = {
      ...(nodeOptions?.resourceLimits === undefined ? {} : { resourceLimits: nodeOptions.resourceLimits }),
      ...(nodeOptions?.execArgv === undefined ? {} : { execArgv: [...nodeOptions.execArgv] }),
      ...(nodeOptions?.env === undefined ? {} : { env: nodeOptions.env }),
      workerData: cancelFlag === undefined ? {} : { cancelFlag },
    }

    const thread =
      entry._tag === "Inline"
        ? new NodeWorkerThread(NODE_INLINE_WORKER_SOURCE, { ...shared, eval: true })
        : new NodeWorkerThread(entry.url, shared)

    return {
      postMessage(message, transferList) {
        if (transferList !== undefined && transferList.length > 0) {
          thread.postMessage(message, [...transferList])
        } else {
          thread.postMessage(message)
        }
      },
      onMessage(listener) {
        thread.on("message", listener)
      },
      onError(listener) {
        thread.on("error", listener)
      },
      onExit(listener) {
        thread.on("exit", listener)
      },
      async terminate() {
        await thread.terminate()
      },
      ref() {
        thread.ref()
      },
      unref() {
        thread.unref()
      },
    }
  },
})

/**
 * Provide a scoped Node `worker_threads` pool for inline `Worker.fn` and
 * `Worker.map` tasks.
 */
export const pool = (options?: NodePoolOptions): LayerType<PoolKey, WorkerError> =>
  buildPoolLayer(PoolTag, createNodeDriver(options), options)

/**
 * Provide a scoped Node `worker_threads` pool for a `Worker.define` module
 * contract.
 */
export const layer = <Key extends string, P extends Procedures>(
  contract: WorkerTag<Key, P>,
  options: NodeModulePoolOptions,
): LayerType<Key, WorkerError> => {
  const driver = createNodeDriver(options)
  const config = resolvePoolConfig(options, driver.defaultMaxWorkers())
  return Layer.fx(
    contract,
    makeFx<WorkerService<P>, WorkerError, Scope.Key>(function* () {
      const { internal, warmup, shutdown } = createPoolInternal(driver, { _tag: "Module", url: options.url }, config)
      const scope = yield* ScopeTag
      yield* scope.addFinalizer(() => fxPromise(() => shutdown()))
      yield* interruptibleAsync<void, WorkerError>(
        () => warmup(),
        () => {
          void shutdown()
        },
      )
      return buildModuleService(contract, internal)
    }),
  )
}

/**
 * Bind a `Worker.define` contract's `Fx` and `Stream` handlers to Node's
 * `parentPort` inside a worker entrypoint file.
 */
export const serve = <Key extends string, P extends Procedures, R = never, E = never>(
  contract: WorkerTag<Key, P>,
  options: ServeOptions<P, R, E>,
): void => {
  if (parentPort === null) {
    throw new Error("NodeWorker.serve must be called inside a Node worker_threads worker.")
  }
  const channel = parentPort
  const port: WorkerPort = {
    postMessage(message, transferList) {
      if (transferList !== undefined && transferList.length > 0) {
        channel.postMessage(message, [...transferList])
      } else {
        channel.postMessage(message)
      }
    },
    onMessage(listener) {
      channel.on("message", listener)
    },
    close() {
      channel.close()
    },
  }
  serveOnPort(port, contract, options)
}
