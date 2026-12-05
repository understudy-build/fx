import type { Exit } from "../exit/exit.ts"
import { withRuntimeState } from "../fx/fx.runtime.ts"
import type { RuntimeState } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"
import type { SpanKind } from "../trace/trace.ts"
import type { Event, Fields, Observer, TraceContext } from "./operation.ts"

type Options = {
  readonly operation: string
  readonly kind: SpanKind
  readonly fields: Fields
}

const OperationFrameTypeId: unique symbol = Symbol("@understudy-build/fx/OperationFrame")

type Frame = Options & {
  readonly [OperationFrameTypeId]: true
  readonly startedAt: number
  readonly startedAtMonotonic: number
  readonly observers: ReadonlyArray<Observer>
  readonly trace: TraceContext
  readonly fiberId: number | undefined
}

const isFrame = (value: unknown): value is Frame =>
  typeof value === "object" && value !== null && OperationFrameTypeId in value

const isObserver = (value: unknown): value is Observer =>
  typeof value === "object" && value !== null && "observe" in value && typeof value.observe === "function"

const isSpan = (
  value: unknown,
): value is { readonly name: string; readonly context: { readonly traceId: string; readonly spanId: string } } =>
  typeof value === "object" && value !== null && "name" in value && "context" in value

const traceContext = (state: RuntimeState): TraceContext =>
  isSpan(state.currentSpan)
    ? {
        traceId: state.currentSpan.context.traceId,
        spanId: state.currentSpan.context.spanId,
        spanName: state.currentSpan.name,
      }
    : undefined

const timings = (state: RuntimeState, timestamp: number) =>
  state.timings.map((timing) => ({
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
  const observers = state.operationObservers.filter(isObserver)
  const frame: Frame = {
    ...options,
    fields: Object.freeze({ ...state.logFields, ...options.fields }),
    [OperationFrameTypeId]: true,
    startedAt,
    startedAtMonotonic: globalThis.performance.now(),
    observers,
    trace: traceContext(state),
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
    operations: [...state.operations, frame],
  }
}

const complete = (exit: Exit<unknown, unknown>, state: RuntimeState): void => {
  const frame = state.operations.at(-1)
  if (!isFrame(frame)) return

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
