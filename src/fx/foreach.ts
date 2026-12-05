import type { Exit } from "../exit/exit.ts"
import type { Concurrency } from "../queue/queue.types.ts"
import { ok } from "../result/result.ts"
import { dual } from "../shared/dual.ts"
import { makeFx } from "./fx.make.ts"
import { captureExit, forkFiber, interruptibleAsync, replayExit } from "./fx.runtime.ts"
import type { RuntimeFiber } from "./fx.runtime.ts"
import type { Fx } from "./fx.types.ts"

/* oxlint-disable no-unsafe-type-assertion, no-await-in-loop -- Fx.forEach and Fx.forEachDiscard erase the mapped effect's channels while supervising child fibers, and the supervisor settles workers one race at a time. */

type Options = {
  readonly concurrency?: Concurrency
}

type ForEach = {
  <A, B, E, R>(self: Iterable<A>, f: (a: A, i: number) => Fx<B, E, R>, options?: Options): Fx<Array<B>, E, R>
  <A, B, E, R>(f: (a: A, i: number) => Fx<B, E, R>, options?: Options): (self: Iterable<A>) => Fx<Array<B>, E, R>
}

type ForEachDiscard = {
  <A, B, E, R>(self: Iterable<A>, f: (a: A, i: number) => Fx<B, E, R>, options?: Options): Fx<void, E, R>
  <A, B, E, R>(f: (a: A, i: number) => Fx<B, E, R>, options?: Options): (self: Iterable<A>) => Fx<void, E, R>
}

const isIterable = (value: unknown): value is Iterable<unknown> =>
  value !== null &&
  value !== undefined &&
  typeof (value as { [Symbol.iterator]?: unknown })[Symbol.iterator] === "function"

const workerCount = (concurrency: Concurrency | undefined, items: number): number =>
  concurrency === undefined || concurrency === "unbounded" ? items : Math.max(1, Math.min(concurrency, items))

/**
 * Await every worker; on the first non-Ok exit, interrupt the rest and settle
 * with that exit. Runs on the parent fiber so parent interruption interrupts
 * the workers through the `interrupt` hook.
 */
const supervise = <E>(workers: ReadonlyArray<RuntimeFiber<void, E>>): Fx<Exit<void, E>> =>
  interruptibleAsync<Exit<void, E>, never>(
    async () => {
      const pending = new Map(workers.map((worker) => [worker, worker.await().then((exit) => ({ worker, exit }))]))
      while (pending.size > 0) {
        const { worker, exit } = await Promise.race(pending.values())
        pending.delete(worker)
        if (exit._tag !== "Ok") {
          await Promise.all([...pending.keys()].map((other) => other.interrupt()))
          return ok(exit)
        }
      }
      return ok({ _tag: "Ok", value: undefined })
    },
    () => {
      for (const worker of workers) void worker.interrupt()
    },
  )

/** Run `f` over `self`; with `collect`, each run gathers values in a fresh array at their input index. */
const run = <A, B, E, R>(
  self: Iterable<A>,
  f: (a: A, i: number) => Fx<B, E, R>,
  options: { readonly concurrency: Concurrency | undefined; readonly collect: boolean },
): Fx<Array<B> | undefined, E, R> => {
  const items = [...self]

  return makeFx<Array<B> | undefined, E, R>(function* () {
    const results: Array<B> | undefined = options.collect ? [] : undefined

    if (items.length === 0) {
      return results
    }

    const workers = workerCount(options.concurrency, items.length)

    // Sequential: run inline on the current fiber. Stays synchronous when the
    // mapped effects are, and short-circuits on the first failure by itself.
    if (workers === 1) {
      for (const [index, item] of items.entries()) {
        const value = yield* f(item, index)
        if (results !== undefined) results[index] = value
      }
      return results
    }

    // Concurrent: each worker fiber pulls the next index and runs that child
    // on itself, so children suspend independently and inherit services,
    // interruption, and AbortSignals from the fiber tree.
    let cursor = 0
    const worker = makeFx<void, E, R>(function* () {
      while (cursor < items.length) {
        const index = cursor
        cursor += 1
        const exit = yield* captureExit(f(items[index] as A, index))
        if (exit._tag !== "Ok") {
          return yield* replayExit<never, E>(exit)
        }
        if (results !== undefined) results[index] = exit.value
      }
    })

    const fibers: RuntimeFiber<void, E>[] = []
    for (let i = 0; i < workers; i += 1) {
      fibers.push(yield* forkFiber(worker, false))
    }

    const outcome = yield* supervise(fibers)
    if (outcome._tag !== "Ok") {
      return yield* replayExit<never, E>(outcome)
    }
    return results
  })
}

const isDataFirst = (args: IArguments): boolean => isIterable(args[0]) && typeof args[1] === "function"

export const forEach = dual(
  isDataFirst,
  <A, B, E, R>(self: Iterable<A>, f: (a: A, i: number) => Fx<B, E, R>, options?: Options) =>
    run(self, f, { concurrency: options?.concurrency, collect: true }),
) as ForEach

export const forEachDiscard = dual(
  isDataFirst,
  <A, B, E, R>(self: Iterable<A>, f: (a: A, i: number) => Fx<B, E, R>, options?: Options) =>
    run(self, f, { concurrency: options?.concurrency, collect: false }),
) as ForEachDiscard

/* oxlint-enable no-unsafe-type-assertion */
