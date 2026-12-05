import * as Context from "../context/context.ts"
import type { Context as ContextType } from "../context/context.ts"
import { makeFx } from "../fx/fx.make.ts"
import { withRuntimeState } from "../fx/fx.runtime.ts"
import type { Fx } from "../fx/fx.types.ts"
import type { Scope } from "../scope/scope.ts"
import { resolveService } from "../service/service-resolution.ts"
import type { Tag as ServiceTag } from "../service/service.ts"
import type { Layer, LayerGraphError, LayerNodeDiagnostic } from "./layer.types.ts"
import { MemoMap } from "./memo-map.ts"

/* oxlint-disable no-unsafe-type-assertion, only-throw-error -- This module is the single erased boundary behind opaque Layer values. */

const LayerInternalTypeId: unique symbol = Symbol("@understudy-build/fx/Layer")
let nextNodeSequence = 0

type ProviderOrigin = {
  readonly service: ServiceTag<unknown>
  readonly node: LayerNode
}

type GraphRuntime = {
  readonly memo: MemoMap
  readonly scope: Scope
  readonly providers: ReadonlyMap<string, ReadonlyArray<ProviderOrigin>>
  context: ContextType<unknown>
}

type BaseNode = {
  readonly identity: symbol
  readonly sequence: number
  readonly label: string
  readonly origins: ReadonlyMap<string, ReadonlyArray<ProviderOrigin>>
  readonly validation?: LayerGraphError
}

type PrimitiveNode = BaseNode & {
  readonly kind: "Primitive"
  readonly build: (scope: Scope) => Fx<ContextType<unknown>, unknown, unknown>
}

type MergeNode = BaseNode & {
  readonly kind: "Merge"
  readonly children: ReadonlyArray<LayerNode>
}

type InvalidNode = BaseNode & {
  readonly kind: "Invalid"
}

/** `layer` built after `dependencies`, which only `layer` sees. */
type ProvideNode = BaseNode & {
  readonly kind: "Provide"
  readonly layer: LayerNode
  readonly dependencies: LayerNode
}

type LayerNode = PrimitiveNode | MergeNode | InvalidNode | ProvideNode

type InternalLayer = {
  readonly [LayerInternalTypeId]: LayerNode
}

const diagnosticNode = (node: LayerNode): LayerNodeDiagnostic => ({
  identity: node.identity,
  label: node.label,
})

const makeBase = (label: string): Omit<BaseNode, "origins"> => {
  nextNodeSequence += 1
  return {
    identity: Symbol(label),
    sequence: nextNodeSequence,
    label,
  }
}

const invalidNode = (value: unknown): InvalidNode => ({
  ...makeBase("InvalidLayer"),
  kind: "Invalid",
  origins: new Map(),
  validation: { _tag: "InvalidLayer", value },
})

const nodeOf = (value: unknown): LayerNode => {
  if (typeof value !== "object" || value === null || !(LayerInternalTypeId in value)) {
    return invalidNode(value)
  }
  return (value as InternalLayer)[LayerInternalTypeId]
}

const opaque = <ROut, E, RIn>(node: LayerNode): Layer<ROut, E, RIn> =>
  ({ [LayerInternalTypeId]: node }) as unknown as Layer<ROut, E, RIn>

const mergeOrigins = (nodes: ReadonlyArray<LayerNode>): ReadonlyMap<string, ReadonlyArray<ProviderOrigin>> => {
  const merged = new Map<string, Map<symbol, ProviderOrigin>>()
  for (const node of nodes) {
    for (const [service, origins] of node.origins) {
      const providers = merged.get(service) ?? new Map<symbol, ProviderOrigin>()
      for (const origin of origins) providers.set(origin.node.identity, origin)
      merged.set(service, providers)
    }
  }
  return new Map(
    [...merged].map(([service, providers]) => [
      service,
      [...providers.values()].toSorted((left, right) => left.node.sequence - right.node.sequence),
    ]),
  )
}

const duplicateProvider = (
  origins: ReadonlyMap<string, ReadonlyArray<ProviderOrigin>>,
): LayerGraphError | undefined => {
  const duplicates = [...origins]
    .filter(([, providers]) => providers.length > 1)
    .toSorted((left, right) => {
      const byKey = left[0].localeCompare(right[0])
      if (byKey !== 0) return byKey
      return (left[1][0]?.node.sequence ?? 0) - (right[1][0]?.node.sequence ?? 0)
    })
  const duplicate = duplicates[0]
  if (duplicate === undefined) return undefined
  return {
    _tag: "DuplicateProvider",
    service: duplicate[0],
    providers: duplicate[1].map((origin) => diagnosticNode(origin.node)),
  }
}

const inheritedValidation = (nodes: ReadonlyArray<LayerNode>): LayerGraphError | undefined =>
  nodes.find((node) => node.validation !== undefined)?.validation

export const makePrimitiveLayer = <ROut, E, RIn>(options: {
  readonly label: string
  readonly outputs: ReadonlyArray<ServiceTag<unknown>>
  readonly build: (scope: Scope) => Fx<ContextType<ROut>, E, RIn>
}): Layer<ROut, E, RIn> => {
  const base = makeBase(options.label)
  const origins = new Map<string, ReadonlyArray<ProviderOrigin>>()
  const node: PrimitiveNode = {
    ...base,
    kind: "Primitive",
    origins,
    build: options.build as PrimitiveNode["build"],
  }
  for (const service of options.outputs) origins.set(service.key, [{ service, node }])
  return opaque(node)
}

export const makeMergeLayer = <ROut, E, RIn>(layers: ReadonlyArray<unknown>): Layer<ROut, E, RIn> => {
  const children = layers.map(nodeOf)
  const origins = mergeOrigins(children)
  const validation = inheritedValidation(children) ?? duplicateProvider(origins)
  const node: MergeNode = {
    ...makeBase("Layer.merge"),
    kind: "Merge",
    children,
    origins,
    ...(validation === undefined ? {} : { validation }),
  }
  return opaque(node)
}

export const makeProvideLayer = <ROut, E, RIn>(layer: unknown, dependencies: unknown): Layer<ROut, E, RIn> => {
  const inner = nodeOf(layer)
  const provided = nodeOf(dependencies)
  const origins = new Map<string, ReadonlyArray<ProviderOrigin>>()
  const validation = inheritedValidation([provided, inner])
  const node: ProvideNode = {
    ...makeBase("Layer.provide"),
    kind: "Provide",
    layer: inner,
    dependencies: provided,
    origins,
    ...(validation === undefined ? {} : { validation }),
  }
  // Outside the node, its outputs come from the node itself, so dependencies always build first.
  for (const [service, providers] of inner.origins)
    origins.set(
      service,
      providers.map((origin) => ({ service: origin.service, node })),
    )
  return opaque(node)
}

const defectEffect = (defect: unknown): Fx<never> =>
  // oxlint-disable-next-line require-yield
  makeFx(function* () {
    throw defect
  })

const missingDependency = (
  service: ServiceTag<unknown>,
  consumer: LayerNode,
  ancestry: ReadonlyArray<LayerNode>,
): LayerGraphError => ({
  _tag: "MissingDependency",
  service: service.key,
  consumer: diagnosticNode(consumer),
  path: (ancestry.at(-1) === consumer ? ancestry : [...ancestry, consumer]).map(diagnosticNode),
})

const providerFor = (
  service: ServiceTag<unknown>,
  consumer: LayerNode,
  runtime: GraphRuntime,
  ancestry: ReadonlyArray<LayerNode>,
): { readonly origin: ProviderOrigin; readonly effect: Fx<ContextType<unknown>, unknown> } => {
  const origin = runtime.providers.get(service.key)?.[0]
  if (origin === undefined) throw missingDependency(service, consumer, ancestry)
  return { origin, effect: executeNode(origin.node, runtime, ancestry) }
}

/**
 * Lazily build the graph provider of a service the builder requests but the
 * graph context does not hold yet. Runs in the requesting frame, so nested
 * runtime instructions (`Fx.exit`, forks, ...) inherit graph resolution.
 */
const resolveFromGraph =
  (node: LayerNode, runtime: GraphRuntime, ancestry: ReadonlyArray<LayerNode>) =>
  (request: ServiceTag<unknown>): Fx<unknown, unknown> =>
    makeFx<unknown, unknown>(function* () {
      const provider = providerFor(request, node, runtime, ancestry)
      const providerContext = yield* provider.effect
      const resolution = resolveService(providerContext, request)
      if (resolution?._tag !== "Found") throw missingDependency(request, node, ancestry)
      return resolution.value
    })

const cycleError = (node: LayerNode, ancestry: ReadonlyArray<LayerNode>): LayerGraphError => {
  const start = ancestry.findIndex((ancestor) => ancestor === node)
  const path = [...(start === -1 ? ancestry : ancestry.slice(start)), node]
  return {
    _tag: "Cycle",
    path: path.map(diagnosticNode),
    servicePath: path.flatMap((entry) => {
      const service = entry.origins.keys().next().value
      return service === undefined ? [] : [service]
    }),
  }
}

const executePrimitive = (
  node: PrimitiveNode,
  runtime: GraphRuntime,
  ancestry: ReadonlyArray<LayerNode>,
): Fx<ContextType<unknown>, unknown> => {
  return withRuntimeState(
    node.build(runtime.scope) as Fx<ContextType<unknown>, unknown>,
    (state) => {
      const inherited = Context.omit(state.services, new Set(runtime.providers.keys()))
      runtime.context = Context.merge(inherited, runtime.context)
      return { ...state, services: runtime.context, resolveMissing: resolveFromGraph(node, runtime, ancestry) }
    },
    {
      onExit: (exit) => {
        if (exit._tag !== "Ok") return
        runtime.context = Context.merge(runtime.context, exit.value)
      },
      restore: (parent, nested) => ({
        ...nested,
        services: parent.services,
        resolveMissing: parent.resolveMissing,
      }),
    },
  )
}

const executeMerge = (
  node: MergeNode,
  runtime: GraphRuntime,
  ancestry: ReadonlyArray<LayerNode>,
): Fx<ContextType<unknown>, unknown> =>
  makeFx<ContextType<unknown>, unknown>(function* () {
    let context = Context.empty() as ContextType<unknown>
    for (const child of node.children) {
      const childContext = yield* executeNode(child, runtime, ancestry)
      context = Context.merge(context, childContext)
    }
    return context
  })

/**
 * Build `dependencies` to completion, then `layer` with their services. Both
 * share the graph's memo and scope, so release runs `layer` first; only
 * `layer`'s outputs reach the rest of the graph.
 */
const executeProvide = (
  node: ProvideNode,
  runtime: GraphRuntime,
  ancestry: ReadonlyArray<LayerNode>,
): Fx<ContextType<unknown>, unknown> =>
  makeFx<ContextType<unknown>, unknown>(function* () {
    const inner: GraphRuntime = {
      memo: runtime.memo,
      scope: runtime.scope,
      providers: new Map([...runtime.providers, ...node.dependencies.origins, ...node.layer.origins]),
      context: runtime.context,
    }
    // A memo hit replays the context without merging it, so merge it here: a builder that captures its
    // services instead of yielding them, such as a server, must see every dependency.
    inner.context = Context.merge(inner.context, yield* executeNode(node.dependencies, inner, ancestry))
    const context = yield* executeNode(node.layer, inner, ancestry)
    runtime.context = Context.merge(runtime.context, context)
    return context
  })

const executeRaw = (
  node: LayerNode,
  runtime: GraphRuntime,
  ancestry: ReadonlyArray<LayerNode>,
): Fx<ContextType<unknown>, unknown> => {
  if (node.validation !== undefined) return defectEffect(node.validation)
  switch (node.kind) {
    case "Primitive":
      return executePrimitive(node, runtime, ancestry)
    case "Merge":
      return executeMerge(node, runtime, ancestry)
    case "Provide":
      return executeProvide(node, runtime, ancestry)
    case "Invalid":
      return defectEffect(node.validation)
  }
}

const executeNode = (
  node: LayerNode,
  runtime: GraphRuntime,
  ancestry: ReadonlyArray<LayerNode>,
): Fx<ContextType<unknown>, unknown> =>
  runtime.memo.getOrBuild(
    node,
    ancestry,
    () => executeRaw(node, runtime, [...ancestry, node]),
    () => cycleError(node, ancestry),
  )

export const buildLayer = <ROut, E, RIn>(layer: Layer<ROut, E, RIn>, scope: Scope): Fx<ContextType<ROut>, E, RIn> => {
  const root = nodeOf(layer)
  const runtime: GraphRuntime = {
    memo: new MemoMap(),
    scope,
    providers: root.origins,
    context: Context.empty(),
  }
  return executeNode(root, runtime, []) as Fx<ContextType<ROut>, E, RIn>
}

/* oxlint-enable no-unsafe-type-assertion, only-throw-error */
