import type { Logger } from "./log.ts"

/** A `Log.withTiming` label that is still running. */
type Timing = {
  readonly label: string
  readonly startedAt: number
}

/** Log data each fiber carries: installed loggers, annotated fields, and running timings. */
export type State = {
  readonly loggers: ReadonlyArray<Logger>
  readonly fields: Readonly<Record<string, unknown>>
  readonly timings: ReadonlyArray<Timing>
}

export const initial: State = { loggers: [], fields: {}, timings: [] }

/** A child fiber keeps its parent's loggers, fields, and timings. Updates copy, so the two never share a change. */
export const fork = (state: State): State => state

/** A new root execution keeps the installed loggers and starts without fields or timings. */
export const root = (state: State): State => ({ ...initial, loggers: state.loggers })
