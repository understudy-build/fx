import type { Fx } from "../fx/fx.types.ts"
import type { Option } from "../option/option.types.ts"
import type { Concurrency } from "../queue/queue.types.ts"
import type { Key as ScopeKey } from "../scope/scope.ts"

export const streamKey: unique symbol = Symbol("@understudy-build/fx/Stream")

/** One pull step on an opened stream: a non-empty chunk, or `None` on end. */
export type Pull<A, E, R> = Fx<Option<ReadonlyArray<A>>, E, R>

/**
 * A pull-based, scoped stream of values `A` that may fail with `E` and require
 * services `R`.
 */
export type Stream<out A, out E = never, out R = never> = {
  readonly _tag: "Stream"
  readonly [streamKey]: () => Fx<Pull<A, E, R>, E, R | ScopeKey>
}

export type ValueOf<S> = S extends Stream<infer A, unknown, unknown> ? A : never
export type ErrorOf<S> = S extends Stream<unknown, infer E, unknown> ? E : never
export type RequirementsOf<S> = S extends Stream<unknown, unknown, infer R> ? R : never

export type AsyncEmit<A, E = never> = {
  /** Queue a chunk of values. Returns `false` once the stream has ended or closed. */
  readonly chunk: (values: ReadonlyArray<A>) => boolean
  /** Queue a single value. Returns `false` once the stream has ended or closed. */
  readonly single: (value: A) => boolean
  /** Mark the stream cleanly ended after queued items drain. */
  readonly end: () => void
  /** Fail the stream with a typed domain error after queued items drain. */
  readonly fail: (error: E) => void
  /** Fail the stream with an unexpected defect after queued items drain. */
  readonly defect: (cause: unknown) => void
  /** Aborts when the stream's scope closes (completion, early stop, or interruption). */
  readonly signal: AbortSignal
  /** Register a listener notified with newly available buffer slots for credit-based backpressure. */
  readonly onDemand: (listener: (credits: number) => void) => void
}

export type AsyncOptions = {
  /** Initial credit window for demand-driven sources. Defaults to 16. */
  readonly bufferSize?: number
}

export type MapFxOptions = {
  /** Concurrent effects in flight. Defaults to 1 (sequential). Input order is always preserved. */
  readonly concurrency?: Concurrency
}

export type FlatMapOptions = {
  /** Concurrent inner streams in flight. Defaults to 1 (sequential). */
  readonly concurrency?: Concurrency
}
