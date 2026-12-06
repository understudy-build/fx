/**
 * Run CPU-heavy tasks and typed `Fx` / `Stream` modules in worker threads.
 *
 * **Mental model**
 * - `Worker.fn` turns a self-contained pure function into `(input) => Fx` backed
 *   by the scoped `Worker.Pool` service (`NodeWorker.pool`, `Worker.webPool`, or
 *   `Worker.inlinePool`).
 * - `Worker.define` declares a typed module worker contract (`Service.Tag`) with
 *   `Worker.call` (`Fx`) and `Worker.stream` (`Stream`) procedures. Module
 *   workers run full `Fx` runtimes with `Layer` setup/teardown inside the worker
 *   thread.
 * - Every pool is owned by its `Layer` scope: multiple pools coexist cleanly
 *   with independent `maxWorkers`, `drain`, `idleTimeout`, and `onInterrupt`.
 *
 * **Quickstart**
 *
 * @example
 * ```ts
 * import { Fx, Provide } from "@understudy-build/fx"
 * import { Worker } from "@understudy-build/fx/worker"
 *
 * const upper = Worker.fn((text: string) => text.toUpperCase())
 * const exit = await Fx.runPromise(Provide.layers(Worker.inlinePool())(upper("hello")))
 * // => { _tag: "Ok", value: "HELLO" }
 * ```
 *
 * @module
 */
import { forEach } from "../fx/foreach.ts"
import { makeFx, sync as fxSync } from "../fx/fx.make.ts"
import { interruptibleAsync } from "../fx/fx.runtime.ts"
import { promise as fxPromise } from "../fx/fx.ts"
import type { Fx } from "../fx/fx.types.ts"
import * as Layer from "../layer/layer.ts"
import type { Layer as LayerType } from "../layer/layer.types.ts"
import { decode as decodeWith } from "../schema/schema.ts"
import type { Any } from "../schema/schema.types.ts"
import { Tag as ScopeTag } from "../scope/scope.ts"
import type * as Scope from "../scope/scope.ts"
import * as Service from "../service/service.ts"
import { UnavailableError, WorkerError } from "./worker.errors.ts"
import { buildInlineModuleLayer, buildInlinePoolLayer } from "./worker.inline.ts"
import { PoolTag, createPoolInternal, resolvePoolConfig } from "./worker.pool.ts"
import type { PoolKey } from "./worker.pool.ts"
import { WEB_INLINE_WORKER_SOURCE } from "./worker.protocol.ts"
import type { MainToWorker } from "./worker.protocol.ts"
import { buildModuleService, serveOnPort } from "./worker.serve.ts"
import type { WorkerPort } from "./worker.serve.ts"
import { unwrapTransfer } from "./worker.transfer.ts"
import { contractKey, poolKey, specChannelsKey } from "./worker.types.ts"
import type {
  CallSpec,
  CloneCodec,
  Codec,
  Driver,
  DriverEntry,
  DriverHandle,
  ErrorInput,
  ErrorOutput,
  FnOptions,
  FnOutput,
  InlinePoolOptions,
  Input,
  MapOptions,
  ModulePoolOptions,
  OnInterrupt,
  Pool as PoolType,
  PoolOptions,
  Procedures,
  ServeOptions,
  StreamSpec,
  WorkerFn,
  WorkerService,
  WorkerTag,
} from "./worker.types.ts"

export { UnavailableError, WorkerError } from "./worker.errors.ts"
export type { WorkerErrorReason } from "./worker.errors.ts"
export { transfer } from "./worker.transfer.ts"
export type {
  AnyProcedureSpec,
  CallSpec,
  CloneCodec,
  Codec,
  CodecEncoded,
  CodecType,
  Ctx,
  ErrorInput,
  ErrorOutput,
  Failure,
  FnOptions,
  FnOutput,
  InlinePoolOptions,
  Input,
  MapOptions,
  ModulePoolOptions,
  OnInterrupt,
  Output,
  PoolOptions,
  PoolStats,
  ProcedureClient,
  ProcedureHandler,
  Procedures,
  ServeHandlers,
  ServeOptions,
  Snapshot,
  StreamSpec,
  Transfer,
  Transferable,
  Value,
  WorkerFn,
  WorkerService,
  WorkerTag,
} from "./worker.types.ts"

/* oxlint-disable no-unsafe-type-assertion -- Worker boundary values are validated by protocol tags and optional schemas before typing. */

/**
 * Service tag for the scoped inline worker pool (`Worker.fn` / `Worker.map`).
 * Provide it with `NodeWorker.pool`, `Worker.webPool`, or `Worker.inlinePool`.
 */
export const Pool = PoolTag
export type Pool = PoolType
export type { PoolKey }

// ============================================================================
// Tier 1: Inline tasks (Worker.fn & Worker.map)
// ============================================================================

let nextTaskId = 1
const taskIds = new WeakMap<object, { readonly id: number; readonly source: string }>()

const registerTask = (worker: object): { readonly id: number; readonly source: string } => {
  const existing = taskIds.get(worker)
  if (existing !== undefined) return existing
  const source = Function.prototype.toString.call(worker)
  const record = { id: nextTaskId, source }
  nextTaskId += 1
  taskIds.set(worker, record)
  return record
}

/**
 * Turn a self-contained worker body into a reusable task `(input) => Fx`.
 *
 * Each run starts fresh work on the `Worker.Pool` service, so `Fx.retry`
 * re-runs the worker. Return `ctx.fail(data)` together with `{ error: schema }`
 * for typed failures, and `ctx.transfer(buf)` for zero-copy buffer returns.
 */
export const fn = <I = void, R = unknown, SError extends Any = never, SOutput extends Any = never>(
  worker: WorkerFn<I, R, ErrorInput<SError>>,
  options?: FnOptions<SError, SOutput>,
): ((input: Input<I>) => Fx<FnOutput<R, SOutput>, ErrorOutput<SError> | WorkerError, PoolKey>) => {
  const { id: taskId, source } = registerTask(worker)
  const decodeError = options?.error === undefined ? undefined : decodeWith(options.error)
  const decodeOutput = options?.output === undefined ? undefined : decodeWith(options.output)
  const onInterrupt = options?.onInterrupt

  return (rawInput) =>
    makeFx<FnOutput<R, SOutput>, ErrorOutput<SError> | WorkerError, PoolKey>(function* () {
      const pool = (yield* PoolTag)[poolKey]
      let value: unknown
      let transferList: Array<ArrayBuffer>
      try {
        const unwrapped = unwrapTransfer(rawInput)
        value = unwrapped.value
        transferList = unwrapped.transferList
      } catch (cause) {
        return yield* cause instanceof WorkerError
          ? cause
          : new WorkerError({ reason: "clone", message: "Worker input transfer failed.", cause })
      }
      return yield* pool.runInline<FnOutput<R, SOutput>, ErrorOutput<SError>>({
        taskId,
        source,
        direct: worker as (input: unknown, ctx: unknown) => unknown,
        input: value,
        transferList,
        onInterrupt,
        decodeError: decodeError as
          | ((
              value: unknown,
            ) =>
              | { readonly _tag: "Ok"; readonly value: ErrorOutput<SError> }
              | { readonly _tag: "Err"; readonly error: unknown })
          | undefined,
        decodeOutput: decodeOutput as
          | ((
              value: unknown,
            ) =>
              | { readonly _tag: "Ok"; readonly value: FnOutput<R, SOutput> }
              | { readonly _tag: "Err"; readonly error: unknown })
          | undefined,
      })
    })
}

/**
 * Run an inline worker over each item in parallel and collect results in input
 * order. `concurrency` defaults to the pool's `maxWorkers`. The first failure
 * interrupts remaining items.
 */
export const map = <I, R, SError extends Any = never, SOutput extends Any = never>(
  items: Iterable<Input<I>>,
  worker: WorkerFn<I, R, ErrorInput<SError>>,
  options?: MapOptions<SError, SOutput>,
): Fx<ReadonlyArray<FnOutput<R, SOutput>>, ErrorOutput<SError> | WorkerError, PoolKey> => {
  const task = fn<I, R, SError, SOutput>(worker, options)
  return makeFx<ReadonlyArray<FnOutput<R, SOutput>>, ErrorOutput<SError> | WorkerError, PoolKey>(function* () {
    const concurrency = options?.concurrency ?? (yield* PoolTag).maxWorkers
    return yield* forEach(items, (item) => task(item), { concurrency })
  })
}

// ============================================================================
// Tier 2: Module worker contracts (Worker.define, call, stream, clone)
// ============================================================================

const CLONE_CODEC: CloneCodec<unknown> = Object.freeze({ _tag: "Clone" })

/**
 * Declare a structured-clone channel in `Worker.call` or `Worker.stream` (for
 * binary buffers, typed arrays, `Map`, `Set`, or plain TypeScript types).
 */
export const clone = <T>(): CloneCodec<T> => CLONE_CODEC as CloneCodec<T>

const EMPTY_CHANNELS = Object.freeze([]) as unknown as readonly [() => never, () => never, () => never]

type SpecField<Spec, Key extends string, Constraint> = Spec extends { readonly [P in Key]: infer V }
  ? Exclude<V, undefined> extends Constraint
    ? Exclude<V, undefined>
    : never
  : never

type CallInput = {
  readonly input?: Codec
  readonly output?: Codec
  readonly error?: Any
  readonly onInterrupt?: OnInterrupt
}

type StreamInput = {
  readonly input?: Codec
  readonly chunk: Codec
  readonly error?: Any
  readonly highWaterMark?: number
  readonly onInterrupt?: OnInterrupt
}

/** Declare a request-response (`Fx`) procedure inside `Worker.define`. */
export const call = <const Spec extends CallInput = Record<never, never>>(
  spec?: Spec,
): CallSpec<SpecField<Spec, "input", Codec>, SpecField<Spec, "output", Codec>, SpecField<Spec, "error", Any>> => ({
  _tag: "Call",
  [specChannelsKey]: EMPTY_CHANNELS as unknown as readonly [
    () => SpecField<Spec, "input", Codec>,
    () => SpecField<Spec, "output", Codec>,
    () => SpecField<Spec, "error", Any>,
  ],
  ...(spec?.input === undefined ? {} : { input: spec.input as SpecField<Spec, "input", Codec> }),
  ...(spec?.output === undefined ? {} : { output: spec.output as SpecField<Spec, "output", Codec> }),
  ...(spec?.error === undefined ? {} : { error: spec.error as SpecField<Spec, "error", Any> }),
  ...(spec?.onInterrupt === undefined ? {} : { onInterrupt: spec.onInterrupt }),
})

/** Declare a pull-backpressured streaming (`Stream`) procedure inside `Worker.define`. */
export const stream = <const Spec extends StreamInput>(
  spec: Spec,
): StreamSpec<SpecField<Spec, "input", Codec>, Spec["chunk"], SpecField<Spec, "error", Any>> => ({
  _tag: "Stream",
  [specChannelsKey]: EMPTY_CHANNELS as unknown as readonly [
    () => SpecField<Spec, "input", Codec>,
    () => Spec["chunk"],
    () => SpecField<Spec, "error", Any>,
  ],
  ...(spec.input === undefined ? {} : { input: spec.input as SpecField<Spec, "input", Codec> }),
  chunk: spec.chunk,
  ...(spec.error === undefined ? {} : { error: spec.error as SpecField<Spec, "error", Any> }),
  ...(spec.highWaterMark === undefined ? {} : { highWaterMark: spec.highWaterMark }),
  ...(spec.onInterrupt === undefined ? {} : { onInterrupt: spec.onInterrupt }),
})

/**
 * Define a typed module worker contract that is also a yieldable `Service.Tag`.
 *
 * Provide it with `NodeWorker.layer`, `Worker.webLayer`, `Worker.inlineLayer`,
 * or a plain `Layer.ok` stub in tests.
 */
export const define = <const Key extends string, const P extends Procedures>(
  key: Key,
  procedures: P,
): WorkerTag<Key, P> => {
  const tag = (Service.tag<WorkerService<P>>() as (k: Key) => Service.Tag<WorkerService<P>, Key>)(key)
  return Object.freeze(
    Object.assign({}, tag, {
      [contractKey]: { key, procedures },
    }),
  ) as WorkerTag<Key, P>
}

// ============================================================================
// Web Worker driver & layers (zero node:* imports)
// ============================================================================

const createWebDriver = (): Driver => ({
  defaultMaxWorkers: () => {
    const concurrency =
      typeof navigator === "object" && typeof navigator.hardwareConcurrency === "number"
        ? navigator.hardwareConcurrency
        : 2
    return Math.max(1, concurrency - 1)
  },
  spawn: (entry: DriverEntry, cancelFlag: Int32Array<SharedArrayBuffer> | undefined): DriverHandle => {
    let blobUrl: string | undefined
    let target: string | URL
    if (entry._tag === "Inline") {
      blobUrl = URL.createObjectURL(new Blob([WEB_INLINE_WORKER_SOURCE], { type: "text/javascript" }))
      target = blobUrl
    } else {
      target = entry.url
    }

    const worker = new globalThis.Worker(target, { type: "module" })
    const messageListeners: Array<(message: unknown) => void> = []
    const errorListeners: Array<(cause: unknown) => void> = []

    worker.addEventListener("message", (event) => {
      for (const listener of messageListeners) listener(event.data)
    })
    worker.addEventListener("error", (event) => {
      const cause = event.error ?? new Error(event.message || "Web Worker error")
      for (const listener of errorListeners) listener(cause)
    })
    worker.addEventListener("messageerror", (event) => {
      for (const listener of errorListeners) listener(event)
    })

    worker.postMessage({ type: "init", ...(cancelFlag === undefined ? {} : { cancelFlag }) } satisfies MainToWorker)

    return {
      postMessage(message, transferList) {
        if (transferList !== undefined && transferList.length > 0) {
          worker.postMessage(message, [...transferList])
        } else {
          worker.postMessage(message)
        }
      },
      onMessage(listener) {
        messageListeners.push(listener)
      },
      onError(listener) {
        errorListeners.push(listener)
      },
      onExit() {
        // Web Workers report crashes through the error event rather than exit codes.
      },
      terminate() {
        worker.terminate()
        if (blobUrl !== undefined) URL.revokeObjectURL(blobUrl)
        return Promise.resolve()
      },
    }
  },
})

const ensureWebWorker = (): UnavailableError | undefined =>
  typeof globalThis.Worker === "function"
    ? undefined
    : new UnavailableError({
        missing: "Worker",
        message: "Global Web Worker constructor is unavailable in this environment.",
      })

/** Provide a scoped Web Worker pool for inline `Worker.fn` / `Worker.map` tasks. */
export const webPool = (options?: PoolOptions): LayerType<PoolKey, UnavailableError | WorkerError> => {
  const driver = createWebDriver()
  const config = resolvePoolConfig(options, driver.defaultMaxWorkers())
  return Layer.fx(
    PoolTag,
    makeFx<Pool, UnavailableError | WorkerError, Scope.Key>(function* () {
      const missing = ensureWebWorker()
      if (missing !== undefined) return yield* missing
      const { internal, warmup, shutdown } = createPoolInternal(driver, { _tag: "Inline" }, config)
      const scope = yield* ScopeTag
      yield* scope.addFinalizer(() => fxPromise(() => shutdown()))
      yield* interruptibleAsync<void, WorkerError>(
        () => warmup(),
        () => {
          void shutdown()
        },
      )
      return {
        maxWorkers: internal.maxWorkers,
        stats: fxSync(() => internal.stats()),
        [poolKey]: internal,
      } satisfies PoolType
    }),
  )
}

/** Provide a scoped Web Worker pool for a `Worker.define` module contract. */
export const webLayer = <Key extends string, P extends Procedures>(
  contract: WorkerTag<Key, P>,
  options: ModulePoolOptions,
): LayerType<Key, UnavailableError | WorkerError> => {
  const driver = createWebDriver()
  const config = resolvePoolConfig(options, driver.defaultMaxWorkers())
  return Layer.fx(
    contract,
    makeFx<WorkerService<P>, UnavailableError | WorkerError, Scope.Key>(function* () {
      const missing = ensureWebWorker()
      if (missing !== undefined) return yield* missing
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

/** Bind a `Worker.define` contract's handlers inside a Web Worker entrypoint (`self`). */
export const serveWeb = <Key extends string, P extends Procedures, R = never, E = never>(
  contract: WorkerTag<Key, P>,
  options: ServeOptions<P, R, E>,
): void => {
  const scope = globalThis as unknown as {
    postMessage: (message: unknown, transfer?: Array<ArrayBuffer>) => void
    addEventListener: (type: "message", listener: (event: MessageEvent) => void) => void
    close?: () => void
  }
  const port: WorkerPort = {
    postMessage(message, transferList) {
      if (transferList !== undefined && transferList.length > 0) {
        scope.postMessage(message, [...transferList])
      } else {
        scope.postMessage(message)
      }
    },
    onMessage(listener) {
      scope.addEventListener("message", (event) => listener(event.data))
    },
    close() {
      scope.close?.()
    },
  }
  serveOnPort(port, contract, options)
}

// ============================================================================
// In-process test layers (zero threads)
// ============================================================================

/** Provide an in-process `Worker.Pool` layer for fast unit and seam tests. */
export const inlinePool = (options?: InlinePoolOptions): LayerType<PoolKey> => buildInlinePoolLayer(PoolTag, options)

/** Provide an in-process `Layer` for a `Worker.define` contract without spawning threads. */
export const inlineLayer = <Key extends string, P extends Procedures, R = never, E = never>(
  contract: WorkerTag<Key, P>,
  options: ServeOptions<P, R, E> & { readonly clone?: boolean },
): LayerType<Key, E | WorkerError> => buildInlineModuleLayer(contract, options)

/* oxlint-enable no-unsafe-type-assertion */
