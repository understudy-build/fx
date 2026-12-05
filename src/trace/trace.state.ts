import type { Span, Tracer } from "./trace.ts"

/* oxlint-disable typescript/prefer-readonly-parameter-types -- Span is a public type with method members; these functions never call them. */

/** Trace data each fiber carries. */
export type State = {
  /** Installed by `Trace.layer`; `undefined` means spans carry ids only. */
  readonly tracer: Tracer | undefined
  /** Parent of the next span, also in child fibers. */
  readonly current: Span | undefined
  /** The span this fiber opened, the one `Trace.set` and `Trace.event` write to. */
  readonly local: Span | undefined
  /** Attributes every span opened here starts with. */
  readonly attributes: Readonly<Record<string, unknown>>
}

export const initial: State = { tracer: undefined, current: undefined, local: undefined, attributes: {} }

/** A child fiber parents its spans under the current span, but cannot write to or end the span its parent opened. */
export const fork = (state: State): State => ({ ...state, local: undefined })

/** A new root execution keeps the installed tracer and starts outside any span. */
export const root = (state: State): State => ({ ...initial, tracer: state.tracer })
