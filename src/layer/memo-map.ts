import type { Exit } from "../exit/exit.ts"
import { makeFx } from "../fx/fx.make.ts"
import { awaitExit, replayExit, withRuntimeState } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"

/* oxlint-disable no-unsafe-type-assertion -- The memo table stores erased Fx exits and replays their exact channels. */

type Completion<A, E> = Promise<Exit<A, E>>

type MemoState<A, E> =
  | {
      readonly _tag: "Building"
      readonly completion: Completion<A, E>
      readonly complete: (exit: Exit<A, E>) => void
    }
  | { readonly _tag: "Built"; readonly value: A }
  | { readonly _tag: "Failed"; readonly exit: Exclude<Exit<A, E>, { readonly _tag: "Ok" }> }

const awaitBuild = <A, E>(getExit: () => Exit<A, E> | Promise<Exit<A, E>>): Fx<A, E> =>
  makeFx<A, E>(function* () {
    return yield* replayExit(yield* awaitExit(getExit))
  })

/** Per-execution layer node memoization. This type is intentionally internal. */
export class MemoMap {
  private readonly cache = new Map<object, MemoState<unknown, unknown>>()
  private readonly waitsFor = new Map<object, Set<object>>()

  private reaches(start: object, target: object, visited = new Set<object>()): boolean {
    if (start === target) return true
    if (visited.has(start)) return false
    visited.add(start)
    for (const dependency of this.waitsFor.get(start) ?? []) {
      if (this.reaches(dependency, target, visited)) return true
    }
    return false
  }

  private addWait(requester: object, dependency: object): void {
    const dependencies = this.waitsFor.get(requester) ?? new Set<object>()
    dependencies.add(dependency)
    this.waitsFor.set(requester, dependencies)
  }

  private removeWait(requester: object, dependency: object): void {
    const dependencies = this.waitsFor.get(requester)
    dependencies?.delete(dependency)
    if (dependencies?.size === 0) this.waitsFor.delete(requester)
  }

  getOrBuild<A, E>(
    key: object,
    ancestry: ReadonlyArray<object>,
    build: () => Fx<A, E>,
    cycle: () => unknown,
  ): Fx<A, E> {
    const cached = this.cache.get(key) as MemoState<A, E> | undefined

    if (cached?._tag === "Built") {
      return replayExit({ _tag: "Ok", value: cached.value })
    }
    if (cached?._tag === "Failed") {
      return replayExit(cached.exit)
    }
    if (cached?._tag === "Building") {
      const requester = ancestry.at(-1)
      if (ancestry.includes(key) || (requester !== undefined && this.reaches(key, requester))) {
        return replayExit({ _tag: "Defect", defect: cycle() })
      }
      if (requester === undefined) return awaitBuild(() => cached.completion)
      this.addWait(requester, key)
      return awaitBuild(async () => {
        try {
          return await cached.completion
        } finally {
          this.removeWait(requester, key)
        }
      })
    }

    let complete!: (exit: Exit<A, E>) => void
    const completion = new Promise<Exit<A, E>>((resolve) => {
      complete = resolve
    })
    this.cache.set(key, { _tag: "Building", completion, complete } as MemoState<unknown, unknown>)

    let effect: Fx<A, E>
    try {
      effect = build()
    } catch (defect) {
      const exit = { _tag: "Defect", defect } as const
      this.cache.set(key, { _tag: "Failed", exit } as MemoState<unknown, unknown>)
      complete(exit)
      return replayExit(exit)
    }

    return withRuntimeState(effect, (state) => state, {
      onExit: (exit) => {
        this.cache.set(
          key,
          exit._tag === "Ok"
            ? ({ _tag: "Built", value: exit.value } as MemoState<unknown, unknown>)
            : ({ _tag: "Failed", exit } as MemoState<unknown, unknown>),
        )
        complete(exit)
      },
      restore: (_parent, nested) => nested,
    })
  }
}

/* oxlint-enable no-unsafe-type-assertion */
