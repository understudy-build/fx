import type { Frame } from "./operation.runtime.ts"
import type { Observer } from "./operation.ts"

/** Operation data each fiber carries: installed observers and the operations it runs inside, innermost last. */
export type State = {
  readonly observers: ReadonlyArray<Observer>
  readonly frames: ReadonlyArray<Frame>
}

export const initial: State = { observers: [], frames: [] }

/** A child fiber keeps its parent's observers and frames. Updates copy, so the two never share a change. */
export const fork = (state: State): State => state

/** A new root execution keeps the installed observers and starts outside any operation. */
export const root = (state: State): State => ({ ...initial, observers: state.observers })
