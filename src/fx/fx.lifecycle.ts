/**
 * Interpreter-owned Fx resource lifecycle combinators.
 *
 * @module
 */
import type { Exit } from "../exit/exit.ts"
import { Tag as ScopeTag } from "../scope/scope.ts"
import type { Key as ScopeKey } from "../scope/scope.ts"
import { makeFx, void_ } from "./fx.make.ts"
import { getRuntimeState, runLifecycle, uninterruptible } from "./fx.runtime.ts"
import type { Fx } from "./fx.types.ts"

/* oxlint-disable no-unsafe-type-assertion, no-unnecessary-type-assertion -- Lifecycle constructors preserve erased Fx channels across the runtime instruction boundary. */

export type Finalizer<A, E, R> = (exit: Exit<A, E>) => Fx<void, never, R>

type Ensuring = {
  <A, E, R, RFinalizer>(effect: Fx<A, E, R>, finalizer: Finalizer<A, E, RFinalizer>): Fx<A, E, R | RFinalizer>
  <A, E, RFinalizer>(finalizer: Finalizer<A, E, RFinalizer>): <R>(effect: Fx<A, E, R>) => Fx<A, E, R | RFinalizer>
}

const makeEnsuring = <A, E, R, RFinalizer>(
  effect: Fx<A, E, R>,
  finalizer: Finalizer<A, E, RFinalizer>,
): Fx<A, E, R | RFinalizer> =>
  runLifecycle(effect as Fx<A, E, R | RFinalizer>, {
    run: finalizer as (exit: Exit<unknown, unknown>) => unknown,
  })

export const ensuring: Ensuring = ((
  effectOrFinalizer: Fx<unknown, unknown, unknown> | Finalizer<unknown, unknown, unknown>,
  maybeFinalizer?: Finalizer<unknown, unknown, unknown>,
) => {
  if (maybeFinalizer === undefined) {
    const finalizer = effectOrFinalizer as Finalizer<unknown, unknown, unknown>
    return (effect: Fx<unknown, unknown, unknown>) => makeEnsuring(effect, finalizer)
  }
  return makeEnsuring(effectOrFinalizer as Fx<unknown, unknown, unknown>, maybeFinalizer)
}) as Ensuring

/** Releases a resource with the `Exit` of the work that used it. */
export type Release<Resource, A, E, R> = (resource: Resource, exit: Exit<A, E>) => Fx<void, never, R>

export function acquireUseRelease<Resource, EAcquire, RAcquire, A, EUse, RUse, RRelease>(
  acquire: Fx<Resource, EAcquire, RAcquire>,
  options: {
    readonly use: (resource: Resource) => Fx<A, EUse, RUse>
    readonly release: Release<Resource, A, EUse, RRelease>
  },
): Fx<A, EAcquire | EUse, RAcquire | RUse | RRelease> {
  return makeFx<A, EAcquire | EUse, RAcquire | RUse | RRelease>(function* () {
    let acquired = false
    let resource!: Resource
    const useEffect = makeFx<A, EAcquire | EUse, RAcquire | RUse>(function* () {
      resource = yield* uninterruptible(acquire)
      acquired = true
      // Observe any interruption requested while acquisition was masked before entering `use`.
      yield* getRuntimeState()
      return yield* options.use(resource)
    })
    return yield* makeEnsuring(useEffect, (exit) =>
      acquired ? options.release(resource, exit as Exit<A, EUse>) : void_,
    )
  })
}

/**
 * Acquire a resource and register its release on the current scope. Acquiring
 * and registering run uninterruptibly, so an acquired resource is always released.
 */
export function acquireRelease<Resource, E, R, RRelease>(
  acquire: Fx<Resource, E, R>,
  release: Release<Resource, unknown, unknown, RRelease>,
): Fx<Resource, E, R | RRelease | ScopeKey> {
  return uninterruptible(
    makeFx<Resource, E, R | RRelease | ScopeKey>(function* () {
      const scope = yield* ScopeTag
      const resource = yield* acquire
      yield* scope.addFinalizer((exit) => release(resource, exit))
      return resource
    }),
  )
}

/* oxlint-enable no-unsafe-type-assertion, no-unnecessary-type-assertion */
