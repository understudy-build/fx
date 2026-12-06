import { TaggedError } from "../data/data.ts"
import type { Exit } from "../exit/exit.ts"
import { ok } from "../result/result.ts"
import { makeFx } from "./fx.make.ts"
import { forkFiber, interruptibleAsync, replayExit } from "./fx.runtime.ts"
import type { RuntimeFiber } from "./fx.runtime.ts"
import type { ErrorOf, Fx, RequirementsOf, ValueOf } from "./fx.types.ts"

/* oxlint-disable no-unsafe-type-assertion -- Selection erases individual fiber channels internally and restores the union on return. */

/** Every effect given to `Fx.firstSuccess` failed with `Err`; `errors` keeps input order. */
export class AllFailedError<E = unknown> extends TaggedError("AllFailedError")<{
  readonly errors: ReadonlyArray<unknown>
}> {
  declare readonly errors: ReadonlyArray<E>
}

export type NonEmptyEffects = readonly [Fx<unknown, unknown, unknown>, ...Array<Fx<unknown, unknown, unknown>>]

/**
 * Fork every effect, then wait until `pick` accepts an exit. Unfinished losers
 * are interrupted before the selection settles; interrupting the caller
 * interrupts all of them.
 */
const select = <A, E, B, F>(
  effects: NonEmptyEffects,
  pick: (exits: ReadonlyArray<Exit<A, E> | undefined>, index: number) => Exit<B, F> | undefined,
): Fx<B, F, unknown> =>
  makeFx<B, F, unknown>(function* () {
    if (effects.length === 0) throw new TypeError("Fx selection expects at least one effect.")
    const fibers: Array<RuntimeFiber<A, E>> = []
    for (const effect of effects) fibers.push(yield* forkFiber(effect as Fx<A, E, unknown>, false))

    const exit = yield* interruptibleAsync<Exit<B, F>, never>(
      async () => {
        const exits: Array<Exit<A, E> | undefined> = Array.from({ length: fibers.length })
        const pending = new Map(fibers.map((fiber, index) => [index, fiber.await().then((done) => ({ index, done }))]))
        while (pending.size > 0) {
          // oxlint-disable-next-line no-await-in-loop -- Selection settles one exit at a time.
          const { index, done } = await Promise.race(pending.values())
          pending.delete(index)
          exits[index] = done
          const picked = pick(exits, index)
          if (picked !== undefined) {
            // oxlint-disable-next-line no-await-in-loop -- Losers stop before the selection settles.
            await Promise.all([...pending.keys()].map((other) => fibers[other]!.interrupt()))
            return ok(picked)
          }
        }
        throw new Error("Unreachable: selection settles once every exit is known.")
      },
      () => {
        for (const fiber of fibers) void fiber.interrupt()
      },
    )
    return yield* replayExit(exit)
  })

/**
 * Settle with the first effect to finish, success or failure, and interrupt
 * the rest.
 */
export const race = <const T extends NonEmptyEffects>(
  effects: T,
): Fx<ValueOf<T[number]>, ErrorOf<T[number]>, RequirementsOf<T[number]>> =>
  select(effects, (exits, index) => exits[index]) as Fx<
    ValueOf<T[number]>,
    ErrorOf<T[number]>,
    RequirementsOf<T[number]>
  >

/**
 * Settle with the first effect to succeed and interrupt the rest. If every
 * effect fails with `Err`, fail with `AllFailedError` holding the errors in
 * input order. A defect or interruption settles immediately.
 */
export const firstSuccess = <const T extends NonEmptyEffects>(
  effects: T,
): Fx<ValueOf<T[number]>, AllFailedError<ErrorOf<T[number]>>, RequirementsOf<T[number]>> =>
  select(effects, (exits, index) => {
    const exit = exits[index]!
    if (exit._tag !== "Err") return exit
    if (exits.some((other) => other === undefined)) return undefined
    const errors = exits.map((other) => (other as { readonly error: unknown }).error)
    return { _tag: "Err", error: new AllFailedError({ errors }) }
  }) as Fx<ValueOf<T[number]>, AllFailedError<ErrorOf<T[number]>>, RequirementsOf<T[number]>>

/* oxlint-enable no-unsafe-type-assertion */
