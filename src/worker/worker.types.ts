import type { Input as DurationInput } from "../duration/duration.ts"
import type { Fx } from "../fx/fx.types.ts"
import type { Layer } from "../layer/layer.types.ts"
import type { Concurrency } from "../queue/queue.types.ts"
import type { Any, Encoded, Type } from "../schema/schema.types.ts"
import type * as Service from "../service/service.ts"
import type { Stream } from "../stream/stream.types.ts"
import type { WorkerError } from "./worker.errors.ts"

export const poolKey: unique symbol = Symbol("@understudy-build/fx/Worker/pool")
export const contractKey: unique symbol = Symbol("@understudy-build/fx/Worker/contract")

/**
 * Metadata about the fiber that started a worker run, copied into the worker.
 */
export type Snapshot = {
  readonly fiberId: number | undefined
  readonly logFields: Record<string, unknown>
  readonly trace:
    | {
        readonly traceId: string
        readonly spanId: string
        readonly traceFlags?: number
      }
    | undefined
}

declare const FailureId: unique symbol

/** A typed failure returned from an inline worker with `ctx.fail`. */
export type Failure<F> = { readonly [FailureId]: F }

/** Values whose underlying `ArrayBuffer` memory can move across threads without copying. */
export type Transferable = ArrayBuffer | ArrayBufferView

declare const TransferId: unique symbol

/** A value marked with `Worker.transfer`: the receiving thread takes its buffer memory. */
export type Transfer<T = unknown> = { readonly [TransferId]: T }

/** What a worker call accepts: the input, or an object input marked with `Worker.transfer`. */
export type Input<I> = I | (I extends object ? Transfer<I> : never)

/** What a module worker handler may return: the output, or an object output marked with `Worker.transfer`. */
export type Output<O> = O | (O extends object ? Transfer<O> : never)

/** Behavior when the calling fiber is interrupted while a task is running on a worker. */
export type OnInterrupt = "cooperative" | "terminate"

/**
 * Context passed to an inline `Worker.fn` body as its second argument.
 */
export type Ctx<F = never> = {
  readonly runtime: Snapshot
  /** Aborts when the calling fiber is interrupted. Works with or without `SharedArrayBuffer`. */
  readonly signal: AbortSignal
  /** Synchronous lock-free check when `SharedArrayBuffer` exists; falls back to `signal.aborted`. */
  readonly cancelled: () => boolean
  /** Return a typed failure, decoded by `options.error` on the main thread. */
  readonly fail: (error: F) => Failure<F>
  /** Mark a buffer (or structured value with buffers) for zero-copy transfer back to the main thread. */
  readonly transfer: {
    <T extends Transferable>(value: T): T
    <T extends object>(value: T, buffers: ReadonlyArray<Transferable>): T
  }
}

/** An inline worker body: one input and an optional context. */
export type WorkerFn<I, R, F = never> = (input: I, ctx: Ctx<F>) => R

/** The success value of an inline worker returning `R`. */
export type Value<R> = Exclude<Awaited<R>, Failure<unknown>>

/** The plain wire data an inline worker passes to `ctx.fail` for an error schema `S`. */
export type ErrorInput<S> = [S] extends [never] ? never : S extends Any ? Encoded<S> : never

/** The decoded domain error a caller receives for an error schema `S`. */
export type ErrorOutput<S> = [S] extends [never] ? never : S extends Any ? Type<S> : never

/** The caller-facing return type of an inline worker, decoded with `SOutput` when provided. */
export type FnOutput<R, SOutput> = [SOutput] extends [never] ? Value<R> : SOutput extends Any ? Type<SOutput> : Value<R>

export type FnOptions<SError extends Any = never, SOutput extends Any = never> = {
  /** Decodes the data an inline worker returns via `ctx.fail` into the caller's error type. */
  readonly error?: SError
  /** Optional schema to decode the worker's return value on the main thread. */
  readonly output?: SOutput
  /** Override the pool's default interruption strategy for this task. */
  readonly onInterrupt?: OnInterrupt
}

export type MapOptions<SError extends Any = never, SOutput extends Any = never> = FnOptions<SError, SOutput> & {
  /** Items in flight at once. Defaults to the pool's `maxWorkers`. */
  readonly concurrency?: Concurrency
}

export type PoolStats = {
  readonly active: number
  readonly idle: number
  readonly queued: number
  readonly maxWorkers: number
}

export type PoolOptions = {
  /** Maximum concurrent worker threads. Defaults to `Math.max(1, availableParallelism - 1)`. */
  readonly maxWorkers?: number
  /** Workers spawned eagerly when the layer acquires. Defaults to `0` (lazy). */
  readonly minWorkers?: number
  /** Evict idle workers above `minWorkers` after this duration. Default: keep until scope close. */
  readonly idleTimeout?: DurationInput
  /** Waiting queue capacity before callers suspend for room. Defaults to `"unbounded"`. */
  readonly maxQueue?: number | "unbounded"
  /** Grace period for in-flight tasks when the layer scope closes. Defaults to `0`. */
  readonly drain?: DurationInput
  /** Default interruption strategy for tasks on this pool. Defaults to `"cooperative"`. */
  readonly onInterrupt?: OnInterrupt
}

export type InlinePoolOptions = {
  /** Maximum concurrent in-process tasks. Defaults to `4`. */
  readonly maxWorkers?: number
  /** Clone inputs/outputs via `structuredClone` and detach transferred buffers. Defaults to `true`. */
  readonly clone?: boolean
  /** Rebuild `Worker.fn` bodies with `new Function` to catch outer closures. Defaults to `true`. */
  readonly isolate?: boolean
}

export type PoolInternal = {
  readonly maxWorkers: number
  readonly stats: () => PoolStats
  readonly runInline: <A, E>(request: {
    readonly taskId: number
    readonly source: string
    readonly direct?: (input: unknown, ctx: Ctx<unknown>) => unknown
    readonly input: unknown
    readonly transferList: ReadonlyArray<ArrayBuffer>
    readonly onInterrupt: OnInterrupt | undefined
    readonly decodeError:
      | ((
          value: unknown,
        ) => { readonly _tag: "Ok"; readonly value: E } | { readonly _tag: "Err"; readonly error: unknown })
      | undefined
    readonly decodeOutput:
      | ((
          value: unknown,
        ) => { readonly _tag: "Ok"; readonly value: A } | { readonly _tag: "Err"; readonly error: unknown })
      | undefined
  }) => Fx<A, E | WorkerError>
  readonly callModule: <A, E>(request: {
    readonly name: string
    readonly input: unknown
    readonly transferList: ReadonlyArray<ArrayBuffer>
    readonly onInterrupt: OnInterrupt | undefined
    readonly decodeError:
      | ((
          value: unknown,
        ) => { readonly _tag: "Ok"; readonly value: E } | { readonly _tag: "Err"; readonly error: unknown })
      | undefined
    readonly decodeOutput:
      | ((
          value: unknown,
        ) => { readonly _tag: "Ok"; readonly value: A } | { readonly _tag: "Err"; readonly error: unknown })
      | undefined
  }) => Fx<A, E | WorkerError>
  readonly streamModule: <A, E>(request: {
    readonly name: string
    readonly input: unknown
    readonly transferList: ReadonlyArray<ArrayBuffer>
    readonly onInterrupt: OnInterrupt | undefined
    readonly highWaterMark: number
    readonly decodeError:
      | ((
          value: unknown,
        ) => { readonly _tag: "Ok"; readonly value: E } | { readonly _tag: "Err"; readonly error: unknown })
      | undefined
    readonly decodeChunk:
      | ((
          value: unknown,
        ) => { readonly _tag: "Ok"; readonly value: A } | { readonly _tag: "Err"; readonly error: unknown })
      | undefined
  }) => Stream<A, E | WorkerError>
}

/**
 * A scoped worker pool service, provided by `NodeWorker.pool`, `Worker.webPool`,
 * or `Worker.inlinePool`.
 */
export type Pool = {
  readonly maxWorkers: number
  readonly stats: Fx<PoolStats>
  readonly [poolKey]: PoolInternal
}

/** Entry descriptor passed to a platform driver when spawning a worker. */
export type DriverEntry = { readonly _tag: "Inline" } | { readonly _tag: "Module"; readonly url: URL | string }

/** Minimal handle implemented by Node `worker_threads` and Web `Worker` drivers. */
export type DriverHandle = {
  postMessage(message: unknown, transferList?: ReadonlyArray<ArrayBuffer>): void
  onMessage(listener: (message: unknown) => void): void
  onError(listener: (cause: unknown) => void): void
  onExit(listener: (code: number) => void): void
  terminate(): Promise<void>
  ref?(): void
  unref?(): void
}

/** Platform driver that spawns worker threads for the pool core. */
export type Driver = {
  readonly defaultMaxWorkers: () => number
  readonly spawn: (entry: DriverEntry, cancelFlag: Int32Array<SharedArrayBuffer> | undefined) => DriverHandle
}

// ============================================================================
// Tier 2: Module worker contract types
// ============================================================================

declare const CloneTypeId: unique symbol

/** Marker telling a module worker procedure to pass values via structured clone. */
export type CloneCodec<out T> = {
  readonly _tag: "Clone"
  readonly [CloneTypeId]?: () => T
}

/** A wire channel codec: either structured clone (`Worker.clone<T>()`) or an `fx` `Schema`. */
export type Codec<T = unknown> = CloneCodec<T> | Any

/** Decoded TypeScript type for a `Codec`. */
export type CodecType<C> = [C] extends [never]
  ? void
  : C extends CloneCodec<infer T>
    ? T
    : C extends Any
      ? Type<C>
      : void

/** Wire/encoded TypeScript type for a `Codec`. */
export type CodecEncoded<C> = [C] extends [never]
  ? void
  : C extends CloneCodec<infer T>
    ? T
    : C extends Any
      ? Encoded<C>
      : void

export const specChannelsKey: unique symbol = Symbol("@understudy-build/fx/Worker/spec")

export type CallSpec<CInput extends Codec = never, COutput extends Codec = never, SError extends Any = never> = {
  readonly _tag: "Call"
  readonly [specChannelsKey]: readonly [() => CInput, () => COutput, () => SError]
  readonly input?: CInput
  readonly output?: COutput
  readonly error?: SError
  readonly onInterrupt?: OnInterrupt
}

export type StreamSpec<CInput extends Codec = never, CChunk extends Codec = never, SError extends Any = never> = {
  readonly _tag: "Stream"
  readonly [specChannelsKey]: readonly [() => CInput, () => CChunk, () => SError]
  readonly input?: CInput
  readonly chunk: CChunk
  readonly error?: SError
  readonly highWaterMark?: number
  readonly onInterrupt?: OnInterrupt
}

// oxlint-disable-next-line no-explicit-any -- Erased constraint so any CallSpec / StreamSpec satisfies Procedures.
export type AnyProcedureSpec = CallSpec<any, any, any> | StreamSpec<any, any, any>

export type Procedures = Record<string, AnyProcedureSpec>

type CallArgs<I> = [I] extends [void] ? [] : [input: Input<I>]

/** Caller-facing method signature for one procedure in a `Worker.define` contract. */
export type ProcedureClient<P extends AnyProcedureSpec> =
  P extends CallSpec<infer CInput, infer COutput, infer SError>
    ? (...args: CallArgs<CodecType<CInput>>) => Fx<CodecType<COutput>, ErrorOutput<SError> | WorkerError>
    : P extends StreamSpec<infer CInput, infer CChunk, infer SError>
      ? (...args: CallArgs<CodecType<CInput>>) => Stream<CodecType<CChunk>, ErrorOutput<SError> | WorkerError>
      : never

/** Yielded service shape for a `Worker.define` contract. */
export type WorkerService<P extends Procedures> = {
  readonly [K in keyof P]: ProcedureClient<P[K]>
}

/** A module worker contract that is also a yieldable `Service.Tag`. */
export type WorkerTag<Key extends string, P extends Procedures> = Service.Tag<WorkerService<P>, Key> & {
  readonly [contractKey]: {
    readonly key: Key
    readonly procedures: P
  }
}

/** Handler signature inside a worker file for one procedure in a `Worker.define` contract. */
export type ProcedureHandler<P extends AnyProcedureSpec, R> =
  P extends CallSpec<infer CInput, infer COutput, infer SError>
    ? (input: CodecType<CInput>) => Fx<Output<CodecType<COutput>>, ErrorOutput<SError>, R>
    : P extends StreamSpec<infer CInput, infer CChunk, infer SError>
      ? (input: CodecType<CInput>) => Stream<Output<CodecType<CChunk>>, ErrorOutput<SError>, R>
      : never

export type ServeHandlers<P extends Procedures, R> = {
  readonly [K in keyof P]: ProcedureHandler<P[K], R>
}

export type ServeOptions<P extends Procedures, R = never, E = never> = [R] extends [never]
  ? {
      readonly layer?: Layer<R, E>
      readonly handlers: ServeHandlers<P, R>
    }
  : {
      readonly layer: Layer<R, E>
      readonly handlers: ServeHandlers<P, R>
    }

export type ModulePoolOptions = PoolOptions & {
  /** URL or file path to the worker entrypoint module. */
  readonly url: URL | string
}
