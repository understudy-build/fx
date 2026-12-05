import { FxTypeId } from "./fx.types.ts"
import type { Fx, FxYield } from "./fx.types.ts"

/** Runtime check for the Fx protocol: the type marker plus an iterator. */
export const isFx = (value: unknown): value is Fx<unknown, unknown, unknown> =>
  typeof value === "object" &&
  value !== null &&
  FxTypeId in value &&
  Symbol.iterator in value &&
  typeof value[Symbol.iterator] === "function"

/**
 * Build an Fx from a generator function. This is the one place that spells
 * out the Fx protocol; every internal combinator composes through it.
 */
export const makeFx = <A, E = never, R = never>(body: () => Generator<FxYield<E, R>, A, unknown>): Fx<A, E, R> => ({
  [FxTypeId]: {},
  [Symbol.iterator]: body,
})

/** Run a synchronous function on each execution. A throw becomes a defect. */
export const sync = <A>(evaluate: () => A): Fx<A> =>
  // oxlint-disable-next-line require-yield -- The one Fx body with nothing to yield; other code composes through it.
  makeFx(function* () {
    return evaluate()
  })

/** An Fx that succeeds with no value. */
export const void_: Fx<void> = sync(() => undefined)
