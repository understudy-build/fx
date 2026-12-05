import type { Exit } from "../exit/exit.ts"
import { withRuntimeState } from "../fx/fx.runtime.ts"
import type { RuntimeState } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"
import type { Span, SpanKind } from "../trace/trace.ts"
import type { Event, Fields, Observer, TraceContext } from "./operation.ts"

type Options = {
  readonly operation: string
  readonly kind: SpanKind
  readonly fields: Fields
}

/** An operation in progress, as lifecycle events describe it. */
export type Frame = Options & {
  readonly startedAt: number
  readonly startedAtMonotonic: number
  readonly observers: ReadonlyArray<Observer>
  readonly trace: TraceContext
  readonly fiberId: number | undefined
}

const traceContext = (span: Span | undefined): TraceContext =>
  span === undefined
    ? undefined
    : {
        traceId: span.context.traceId,
        spanId: span.context.spanId,
        spanName: span.name,
      }

const timings = (state: RuntimeState, timestamp: number) =>
  state.log.timings.map((timing) => ({
    label: timing.label,
    elapsedMs: timestamp - timing.startedAt,
  }))

const notify = (observers: ReadonlyArray<Observer>, event: Event): void => {
  for (const observer of observers) {
    try {
      observer.observe(event)
    } catch {
      // Observability is best-effort and must not change the workflow outcome.
    }
  }
}

const start = (options: Options, state: RuntimeState): RuntimeState => {
  const startedAt = Date.now()
  const { observers } = state.operation
  const frame: Frame = {
    ...options,
    fields: Object.freeze({ ...state.log.fields, ...options.fields }),
    startedAt,
    startedAtMonotonic: globalThis.performance.now(),
    observers,
    trace: traceContext(state.trace.current),
    fiberId: state.fiberId,
  }

  notify(observers, {
    _tag: "Started",
    timestamp: new Date(startedAt),
    operation: frame.operation,
    kind: frame.kind,
    fields: frame.fields,
    timings: timings(state, startedAt),
    trace: frame.trace,
    fiberId: frame.fiberId,
  })

  return {
    ...state,
    operation: { ...state.operation, frames: [...state.operation.frames, frame] },
  }
}

const complete = (exit: Exit<unknown, unknown>, state: RuntimeState): void => {
  const frame = state.operation.frames.at(-1)
  if (frame === undefined) return

  const completedAt = Date.now()
  notify(frame.observers, {
    _tag: "Completed",
    timestamp: new Date(completedAt),
    operation: frame.operation,
    kind: frame.kind,
    fields: frame.fields,
    timings: timings(state, completedAt),
    trace: frame.trace,
    fiberId: frame.fiberId,
    durationMs: globalThis.performance.now() - frame.startedAtMonotonic,
    exit,
  })
}

export function withLifecycle<A, E, R>(fx: Fx<A, E, R>, options: Options): Fx<A, E, R> {
  return withRuntimeState(fx, (state) => start(options, state), {
    onExit: (exit, state) => {
      complete(exit, state)
    },
  })
}
