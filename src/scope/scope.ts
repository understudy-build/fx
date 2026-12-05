/**
 * Scope lifecycle management for registering and running finalizers.
 *
 * **Mental model**
 * - A scope tracks cleanup actions and executes them in LIFO order.
 * - Each graph run (`Provide.layers`, `Runtime.open`) owns a scope; `Layer.fx` provides it, and `Fx.acquireRelease` registers cleanup on it.
 *
 * **Common tasks**
 * - Create scopes with `Scope.make`.
 * - Register cleanup with `scope.addFinalizer`.
 * - Close scopes with `scope.close()`; pass an `Exit` to tell finalizers how the work ended.
 *
 * **Gotchas**
 * - Child scopes close before parent finalizers.
 * - Finalizers run under an interruption mask; a suspended finalizer makes `close` suspend.
 *
 * **Quickstart**
 *
 * @example
 * ```ts
 * import { Scope } from "@understudy-build/fx"
 *
 * const scope = Scope.make()
 * const closeFx = scope.close()
 * // => Fx<void>
 * ```
 *
 * @module
 */
import { ok as exitOk } from "../exit/exit.ts"
import type { Exit } from "../exit/exit.ts"
import type { Finalizer } from "../fx/fx.lifecycle.ts"
import { makeFx } from "../fx/fx.make.ts"
import { getRuntimeState, runFinalizers } from "../fx/fx.runtime.ts"
import type { RuntimeFinalizer } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"
import * as Service from "../service/service.ts"

// ============================================================================
// Scope Service
// ============================================================================

type State =
  | { readonly _tag: "Open" }
  | { readonly _tag: "Closing"; readonly exit: Exit<unknown, unknown> }
  | { readonly _tag: "Closed"; readonly exit: Exit<unknown, unknown> }

export type Scope = {
  /**
   * Add a finalizer to be run when the scope closes.
   * Finalizers are run in LIFO order.
   *
   * @param finalizer - A function that returns an Fx to run on cleanup
   * @returns An Fx that completes when the finalizer is registered
   */
  addFinalizer<R>(finalizer: Finalizer<unknown, unknown, R>): Fx<void, never, R>

  /**
   * Close the scope, running all finalizers in LIFO order.
   *
   * @param exit - How the scoped work ended; defaults to `Exit.ok(undefined)`
   * @returns An Fx that completes when all finalizers have run
   */
  close(exit?: Exit<unknown, unknown>): Fx<void>

  /**
   * Fork a child scope.
   * The child scope will be closed when the parent scope closes.
   *
   * @returns A new child scope
   */
  fork(): Scope
}

/** The built-in service tag that `Layer.fx` provides to its builder. */
const Tag = Service.tag<Scope>()("@understudy-build/fx/Scope")

/** Key of the built-in scope service. */
export type Key = Service.Key<typeof Tag>

/**
 * Create a new Scope instance.
 * This is the concrete implementation of the Scope interface.
 *
 * @example
 * ```ts
 * import { Scope } from "@understudy-build/fx"
 *
 * const scope = Scope.make()
 * const closeFx = scope.close()
 * // => Fx<void>
 * ```
 */
export function make(): Scope {
  const finalizers: RuntimeFinalizer[] = []
  let state: State = { _tag: "Open" }
  let closeFx: Fx<void> | undefined
  const children: Scope[] = []

  const scope: Scope = {
    addFinalizer<R>(finalizer: Finalizer<unknown, unknown, R>): Fx<void, never, R> {
      return makeFx<void, never, R>(function* () {
        if (state._tag !== "Open") {
          throw new Error(`Cannot register a finalizer while scope is ${state._tag}.`)
        }
        const runtimeState = yield* getRuntimeState()
        finalizers.push({
          run: finalizer,
          state: runtimeState,
        })
      })
    },

    close(exit: Exit<unknown, unknown> = exitOk(undefined)): Fx<void> {
      if (closeFx !== undefined) return closeFx

      state = { _tag: "Closing", exit }
      const childFinalizers = [...children].toReversed().map((child): RuntimeFinalizer => {
        const childClose = child.close(exit)
        return {
          run: () => childClose,
        }
      })
      const closePlan = [...childFinalizers, ...finalizers.toReversed()]
      const onDone = () => {
        state = { _tag: "Closed", exit }
      }
      closeFx = runFinalizers(exit, closePlan, onDone)
      return closeFx
    },

    fork(): Scope {
      if (state._tag !== "Open") {
        throw new Error(`Cannot fork a child while scope is ${state._tag}.`)
      }
      const child = make()
      children.push(child)
      return child
    },
  }

  return scope
}

// ============================================================================
// Helper Types
// ============================================================================

/**
 * Type utility to exclude Scope from requirements.
 * Used by `Layer.fx` to remove the Scope requirement it provides.
 *
 * @example
 * ```ts
 * import { Scope } from "@understudy-build/fx"
 *
 * type Example = typeof Scope
 * ```
 */
export type ExcludeScope<R> = Exclude<R, Key>

export { Tag }
