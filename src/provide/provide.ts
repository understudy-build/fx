import * as Context from "../context/context.ts"
import { makeFx } from "../fx/fx.make.ts"
import { mergeRuntimeServices, runLifecycle, withRuntimeState } from "../fx/fx.runtime.ts"
import type { ErrorOf, Fx, RequirementsOf, ValueOf } from "../fx/fx.types.ts"
import { buildLayer } from "../layer/layer.internal.ts"
import { merge as mergeLayers } from "../layer/layer.ts"
import type { Layer as LayerType, MergeError, MergeRIn, MergeROut } from "../layer/layer.types.ts"
import { make as makeScope } from "../scope/scope.ts"
import type { Tag as ServiceTag } from "../service/service.ts"

/* oxlint-disable no-unsafe-type-assertion -- layer/service re-thread generic Fx channels through runtime service injection points. */

// ============================================================================
// Provide Layer
// ============================================================================

/**
 * An Fx with `Output` services provided: those requirements leave, the
 * provider's own `Input` requirements and errors `E` join.
 */
type Provided<F extends Fx<unknown, unknown, unknown>, Output, E = never, Input = never> = Fx<
  ValueOf<F>,
  ErrorOf<F> | E,
  Exclude<RequirementsOf<F>, Output> | Input
>

type LayerList = readonly LayerType<unknown, unknown, unknown>[]

function provideLayer<ROut, E2, RIn>(layer: LayerType<ROut, E2, RIn>) {
  return <A, E, R>(fx: Fx<A, E, R>): Fx<A, E | E2, Exclude<R, ROut> | RIn> => {
    return makeFx<A, E | E2, Exclude<R, ROut> | RIn>(function* () {
      const scope = makeScope()

      const body = makeFx<A, E | E2, Exclude<R, ROut> | RIn>(function* () {
        const ctx = yield* buildLayer(layer, scope)
        // Merge the built context into runtime state so nested runtime
        // instructions (Fx.exit, Log.withFields, forked fibers, ...) see
        // the layer's services, not only yields that reach this loop.
        return yield* withRuntimeState(fx as Fx<A, E, unknown>, mergeRuntimeServices(ctx)) as Fx<A, E, Exclude<R, ROut>>
      })

      return yield* runLifecycle(body, { run: (exit) => scope.close(exit) })
    })
  }
}

/**
 * Provide one or more layers to an Fx computation, removing only their output
 * identities. Several layers are merged as by `Layer.merge`, so sibling
 * dependencies resolve by service key regardless of argument order.
 *
 * Inputs the layers do not provide themselves carry forward as requirements
 * of the result, so an outer `Provide.service` or `Provide.layers` can supply
 * them. A run terminal rejects the result until every requirement is met.
 *
 * @param layers - Layers to build once per run of the provided Fx
 * @returns A function that takes an Fx and returns an Fx with the layer outputs provided
 *
 * @example
 * ```ts
 * import { Fx, Layer, Provide, Service, pipe } from "@understudy-build/fx"
 *
 * const Document = Service.tag<{ readonly getById: (id: string) => string }>()("Document")
 * const Team = Service.tag<{ readonly canRead: (id: string) => boolean }>()("Team")
 *
 * const program = Fx.gen(function* () {
 *   const document = yield* Document
 *   const team = yield* Team
 *   return team.canRead("doc-1") ? document.getById("doc-1") : "forbidden"
 * })
 *
 * const exit = Fx.runSync(
 *   pipe(
 *     program,
 *     Provide.layers(
 *       Layer.ok(Document, { getById: (id) => id }),
 *       Layer.ok(Team, { canRead: () => true }),
 *     ),
 *   ),
 * )
 * // => { _tag: "Ok", value: "doc-1" }
 * ```
 */
export function layers<L extends LayerList>(
  ...layers: L
): <F extends Fx<unknown, unknown, unknown>>(fx: F) => Provided<F, MergeROut<L>, MergeError<L>, MergeRIn<L>>
export function layers(...layers: LayerList) {
  const [single] = layers
  if (single !== undefined && layers.length === 1) {
    return provideLayer(single)
  }
  const mergeRuntime = mergeLayers as (...members: LayerList) => LayerType<unknown, unknown, unknown>
  return provideLayer(mergeRuntime(...layers))
}

// ============================================================================
// Provide Service
// ============================================================================

/**
 * Provide a single service to an Fx computation.
 *
 * @param service - The service class (tag)
 * @param impl - The service implementation
 * @returns A function that takes an Fx and returns an Fx with the service provided
 *
 * @example
 * ```ts
 * import { Fx, Provide, Service } from "@understudy-build/fx"
 *
 * const Port = Service.tag<number>()("Port")
 * const readPort = Fx.gen(function* () {
 *   return yield* Port
 * })
 * const provided = Provide.service(Port, 3000)(readPort)
 * const exit = Fx.runSync(provided)
 * // => { _tag: "Ok", value: 3000 }
 * ```
 */
export const service =
  <Self, K extends string>(service: ServiceTag<Self, K>, impl: Self) =>
  <F extends Fx<unknown, unknown, unknown>>(fx: F): Provided<F, K> => {
    return withRuntimeState(
      fx as Fx<unknown, unknown, unknown>,
      mergeRuntimeServices(Context.make(service, impl)),
    ) as Provided<F, K>
  }

/* oxlint-enable no-unsafe-type-assertion */
