/**
 * Opaque, order-independent service graph composition.
 *
 * @module
 */
import * as Context from "../context/context.ts"
import type { Context as ContextType } from "../context/context.ts"
import { makeFx, sync as fxSync } from "../fx/fx.make.ts"
import { resolveMissingWith, withRuntimeState } from "../fx/fx.runtime.ts"
import { ok as fxOk } from "../fx/fx.ts"
import type { Fx } from "../fx/fx.types.ts"
import { Tag as ScopeTag } from "../scope/scope.ts"
import type { ExcludeScope } from "../scope/scope.ts"
import type { Tag as ServiceTag } from "../service/service.ts"
import { makeMergeLayer, makePrimitiveLayer, makeProvideLayer } from "./layer.internal.ts"
import type { Layer as LayerType, LayerGraphError, MergeError, MergeRIn, MergeROut } from "./layer.types.ts"

const contextEffect = <Self, K extends string, E, R>(
  service: ServiceTag<Self, K>,
  effect: Fx<Self, E, R>,
): Fx<ContextType<K>, E, R> =>
  makeFx<ContextType<K>, E, R>(function* () {
    return Context.make(service, yield* effect)
  })

/**
 * Create a layer from a service value.
 *
 * @example
 * ```ts
 * const layer = Layer.ok(Port, 3000)
 * // => Layer<Port>
 * ```
 */
export const ok = <Self, K extends string>(service: ServiceTag<Self, K>, implementation: Self): LayerType<K> =>
  makePrimitiveLayer({
    label: `Layer.ok(${service.key})`,
    outputs: [service as ServiceTag<unknown>],
    build: () => fxSync(() => Context.make(service, implementation)),
  })

/**
 * Create a layer that fails with a typed error.
 *
 * @example
 * ```ts
 * const layer = Layer.err("missing-config")
 * // => Layer<never, "missing-config">
 * ```
 */
export const err = <E>(error: E): LayerType<never, E> =>
  makePrimitiveLayer({
    label: "Layer.err",
    outputs: [],
    build: () =>
      makeFx<never, E>(function* () {
        yield error
        throw new Error("Unreachable: Fx runtime should short-circuit on a layer error.")
      }),
  })

/**
 * Create a service layer from an Fx builder. The builder may require `Scope`:
 * the layer provides the graph run's scope, so cleanup registered with
 * `Fx.acquireRelease` runs when that run closes.
 *
 * @example
 * ```ts
 * const PortLive = Layer.fx(Port, Fx.gen(function* () { return 3000 }))
 * // => a Port layer with the builder's error and requirements
 *
 * const DbLive = Layer.fx(Db, Fx.acquireRelease(connect, (db) => Fx.promise(() => db.end())))
 * // => a Db layer whose connection closes with its graph run
 * ```
 */
export const fx = <Self, K extends string, E, R>(
  service: ServiceTag<Self, K>,
  effect: Fx<Self, E, R>,
): LayerType<K, E, ExcludeScope<R>> =>
  makePrimitiveLayer({
    label: `Layer.fx(${service.key})`,
    outputs: [service as ServiceTag<unknown>],
    build: (scope) =>
      contextEffect(
        service,
        withRuntimeState(
          // oxlint-disable-next-line no-unsafe-type-assertion -- the resolver below answers the Scope requirement.
          effect as Fx<Self, E, ExcludeScope<R>>,
          resolveMissingWith((request) => (request.key === ScopeTag.key ? fxOk(scope) : undefined)),
          {
            restore: (parent, nested) => ({ ...nested, resolveMissing: parent.resolveMissing }),
          },
        ),
      ),
  })

/**
 * Merge layers into one order-independent service graph.
 * Matching outputs automatically satisfy sibling inputs by service key.
 *
 * @example
 * ```ts
 * const graph = Layer.merge(ConfigLive, ClientLive)
 * // => Config and Client outputs with only residual external inputs
 * ```
 */
export function merge<const L extends readonly LayerType<unknown, unknown, unknown>[]>(
  ...layers: L
): LayerType<MergeROut<L>, MergeError<L>, MergeRIn<L>>
export function merge(
  ...layers: ReadonlyArray<LayerType<unknown, unknown, unknown>>
): LayerType<unknown, unknown, unknown> {
  return makeMergeLayer(layers)
}

/**
 * Build `dependencies` before `layer` and give `layer` their services. On
 * release `layer` goes first, so a server drains while its database is still
 * open. The result provides only `layer`'s outputs; a layer value still
 * builds once per graph.
 *
 * @example
 * ```ts
 * const ServerLive = pipe(Layer.fx(Server, listen), Layer.provide(AppLive))
 * // => a server layer that needs nothing AppLive provides
 * ```
 */
export function provide<ROut, E, RIn, ROut2, E2, RIn2>(
  layer: LayerType<ROut, E, RIn>,
  dependencies: LayerType<ROut2, E2, RIn2>,
): LayerType<ROut, E | E2, Exclude<RIn, ROut2> | RIn2>
export function provide<ROut2, E2, RIn2>(
  dependencies: LayerType<ROut2, E2, RIn2>,
): <ROut, E, RIn>(layer: LayerType<ROut, E, RIn>) => LayerType<ROut, E | E2, Exclude<RIn, ROut2> | RIn2>
export function provide(...args: readonly [unknown] | readonly [unknown, unknown]): unknown {
  if (args.length === 2) return makeProvideLayer(args[0], args[1])
  const [dependencies] = args
  return (layer: unknown) => makeProvideLayer(layer, dependencies)
}

export type { LayerType as Layer, LayerGraphError }
export type { Error, Requirements, Services } from "./layer.types.ts"
