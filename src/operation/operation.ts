/**
 * Internal runtime-local operation lifecycle observation.
 *
 * `Fx.gen({ operation })` emits one `Started` event and one `Completed` event.
 * Observers are best-effort and cannot change the workflow outcome.
 *
 * @internal
 */
import * as Context from "../context/context.ts"
import type { Exit } from "../exit/exit.ts"
import { makeFx } from "../fx/fx.make.ts"
import { updateRuntimeState } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"
import { makePrimitiveLayer } from "../layer/layer.internal.ts"
import type { Layer } from "../layer/layer.types.ts"
import type { SpanKind } from "../trace/trace.ts"

/** Structured fields shared by an observed operation and its lifecycle events. */
export type Fields = Readonly<Record<string, unknown>>

/** Trace identity captured when an operation starts. */
export type TraceContext =
  | {
      readonly traceId: string
      readonly spanId: string
      readonly spanName: string
    }
  | undefined

/** Active timing attached to an operation lifecycle event. */
type Timing = {
  readonly label: string
  readonly elapsedMs: number
}

type EventContext = {
  readonly timestamp: Date
  readonly operation: string
  readonly kind: SpanKind
  readonly fields: Fields
  readonly timings: ReadonlyArray<Timing>
  readonly trace: TraceContext
  readonly fiberId: number | undefined
}

/** Event emitted immediately before an observed operation begins. */
type Started = EventContext & {
  readonly _tag: "Started"
}

/**
 * Event emitted exactly once with the observed operation's final exit.
 *
 * Cooperative cancellation is represented by an `Interrupted` exit whose
 * `fiberId` identifies the interrupted operation fiber.
 */
export type Completed = EventContext & {
  readonly _tag: "Completed"
  readonly durationMs: number
  readonly exit: Exit<unknown, unknown>
}

/** Complete operation lifecycle event union. */
export type Event = Started | Completed

/** Best-effort backend for operation lifecycle events. */
export type Observer = {
  readonly observe: (event: Event) => void
}

/** @internal Install operation observers for runtime contract tests and library adapters. */
export const observerLayer = (observers: Observer | ReadonlyArray<Observer>): Layer<never> =>
  makePrimitiveLayer({
    label: "Operation.observerLayer",
    outputs: [],
    build: (): Fx<Context.Context> =>
      makeFx(function* () {
        const installed: ReadonlyArray<Observer> = Array.isArray(observers) ? observers : [observers]
        yield* updateRuntimeState((state) => ({
          ...state,
          operation: { ...state.operation, observers: [...state.operation.observers, ...installed] },
        }))
        return Context.empty()
      }),
  })
