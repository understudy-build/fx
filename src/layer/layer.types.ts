declare const LayerTypeId: unique symbol

/**
 * Opaque description of a service graph.
 *
 * Layers can only be created and composed through the supported constructors.
 * Their graph nodes, builders, provenance, and memo state are internal.
 */
export type Layer<ROut, E = never, RIn = never> = {
  readonly [LayerTypeId]: {
    readonly output: ROut
    readonly error: E
    readonly input: RIn
  }
}

/** Public node information included in structural graph diagnostics. */
export type LayerNodeDiagnostic = {
  readonly identity: symbol
  readonly label: string
}

/** Structural invariant defects emitted while validating or building a graph. */
export type LayerGraphError =
  | {
      readonly _tag: "MissingDependency"
      readonly service: string
      readonly consumer: LayerNodeDiagnostic
      readonly path: ReadonlyArray<LayerNodeDiagnostic>
    }
  | {
      readonly _tag: "Cycle"
      readonly path: ReadonlyArray<LayerNodeDiagnostic>
      readonly servicePath: ReadonlyArray<string>
    }
  | {
      readonly _tag: "DuplicateProvider"
      readonly service: string
      readonly providers: ReadonlyArray<LayerNodeDiagnostic>
    }
  | {
      readonly _tag: "InvalidLayer"
      readonly value: unknown
    }

/** Services provided by a layer. */
export type Services<L> = L extends Layer<infer ROut, unknown, unknown> ? ROut : never
/** Typed failures from building a layer. */
export type Error<L> = L extends Layer<unknown, infer E, unknown> ? E : never
/** Services still required to build a layer. */
export type Requirements<L> = L extends Layer<unknown, unknown, infer RIn> ? RIn : never

export type MergeROut<L extends readonly Layer<unknown, unknown, unknown>[]> = Services<L[number]>
export type MergeError<L extends readonly Layer<unknown, unknown, unknown>[]> = Error<L[number]>
/** Requirements not supplied by any provider in the merged graph. */
export type MergeRIn<L extends readonly Layer<unknown, unknown, unknown>[]> = Exclude<
  Requirements<L[number]>,
  Services<L[number]>
>
