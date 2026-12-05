import type { Concurrency } from "../queue/queue.types.ts"
import type { Any, Encoded, Type } from "../schema/schema.types.ts"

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

/** A typed failure returned from a worker with `ctx.fail`. */
export type Failure<F> = { readonly [FailureId]: F }

/**
 * Context passed to a worker as its second argument.
 *
 * - `cancelled()` turns `true` once the calling fiber is interrupted.
 * - `fail(error)` builds a typed failure; return it from the worker.
 */
export type Ctx<F = never> = {
  readonly runtime: Snapshot
  readonly cancelled: () => boolean
  readonly fail: (error: F) => Failure<F>
}

/** Values whose memory can move to a worker instead of being copied. */
export type Transferable = ArrayBuffer | ArrayBufferView

declare const TransferId: unique symbol

/** A value marked with `Multithread.transfer`: the worker takes its memory. */
export type Transfer<T extends Transferable = Transferable> = { readonly [TransferId]: T }

/** What a worker task accepts: the input, or a transferable input marked with `transfer`. */
export type Input<I> = I | (I extends Transferable ? Transfer<I> : never)

/** A worker body: one input and an optional context. */
export type Worker<I, R, F = never> = (input: I, ctx: Ctx<F>) => R

/** The success value of a worker returning `R`. */
export type Value<R> = Exclude<Awaited<R>, Failure<unknown>>

/** The plain data a worker passes to `ctx.fail` for an error schema `S`. */
export type ErrorInput<S> = [S] extends [never] ? never : S extends Any ? Encoded<S> : never

/** The decoded error a caller receives for an error schema `S`. */
export type ErrorOutput<S> = [S] extends [never] ? never : S extends Any ? Type<S> : never

export type Options<S extends Any> = {
  /** Decodes the data a worker returns through `ctx.fail` into the caller's error type. */
  readonly error?: S
}

export type MapOptions<S extends Any> = Options<S> & {
  /** Items in flight at once. Defaults to the pool's `maxWorkers`. */
  readonly concurrency?: Concurrency
}
