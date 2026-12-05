import type { StandardSchemaV1 } from "@standard-schema/spec"

import type { Prettify } from "../shared/type-utils.types.ts"
import type { FieldId, Node, NodeId, StepId, StepNode } from "./schema.node.ts"

/**
 * A two-way schema: `decode` turns an `Encoded` wire value into a `T`, and
 * `encode` turns a `T` back into its `Encoded` form.
 *
 * Fx schemas are also Standard Schemas, so other libraries can consume them.
 */
export type Schema<T = unknown, E = T> = {
  /** @internal */
  readonly [NodeId]: Node
  readonly "~standard": StandardSchemaV1.Props<E, T>
}

/** Any fx schema. */
// oxlint-disable-next-line no-explicit-any -- `any` lets every Schema<T, E> satisfy the constraint without variance checks.
export type Any = Schema<any, any>

/** The decoded type of a schema. */
export type Type<S extends Any> = NonNullable<S["~standard"]["types"]>["output"]

/** The encoded (wire) type of a schema. */
export type Encoded<S extends Any> = NonNullable<S["~standard"]["types"]>["input"]

/**
 * The type `Schema.refine()` narrows to: the fields already present on `Base`,
 * intersected with the fields the schema proves.
 */
export type Refine<Base, S extends Any> = Base extends unknown ? Prettify<Base & Type<S>> : never

/** One step of `Schema.pipe()`: a check, a transform, a brand or an annotation, from `A` to `B`. */
export type Step<in A, out B> = {
  /** @internal */
  readonly [StepId]: StepNode
  /** @internal */
  readonly "~step"?: { readonly from: (value: A) => void; readonly to: B }
}

/** An object field whose key may be absent. */
export type Optional<S extends Any> = {
  /** @internal */
  readonly [FieldId]: "optional"
  readonly schema: S
}

/** An object field whose key may be absent on the wire and is filled with a default when decoded. */
export type Defaulted<S extends Any> = {
  /** @internal */
  readonly [FieldId]: "defaulted"
  readonly schema: S
  readonly default: () => Type<S>
}

/** What `Schema.object()` takes for each key. */
export type Field = Any | Optional<Any> | Defaulted<Any>

export type Fields = Readonly<Record<string, Field>>

/** The schema behind an object field. */
export type FieldSchema<F> = F extends Optional<infer S> | Defaulted<infer S> ? S : F extends Any ? F : never

type TypeOptionalKeys<F extends Fields> = { [K in keyof F]: F[K] extends Optional<Any> ? K : never }[keyof F]
type EncodedOptionalKeys<F extends Fields> = {
  [K in keyof F]: F[K] extends Optional<Any> | Defaulted<Any> ? K : never
}[keyof F]

/** The decoded type of an object: `Optional` keys may be absent; `Defaulted` keys are always present. */
export type ObjectType<F extends Fields> = Prettify<
  { readonly [K in Exclude<keyof F, TypeOptionalKeys<F>>]: Type<FieldSchema<F[K]>> } & {
    readonly [K in TypeOptionalKeys<F>]?: Type<FieldSchema<F[K]>>
  }
>

/** The encoded type of an object: `Optional` and `Defaulted` keys may be absent. */
export type ObjectEncoded<F extends Fields> = Prettify<
  { readonly [K in Exclude<keyof F, EncodedOptionalKeys<F>>]: Encoded<FieldSchema<F[K]>> } & {
    readonly [K in EncodedOptionalKeys<F>]?: Encoded<FieldSchema<F[K]>>
  }
>

/** A schema built by `Schema.object()`. Its `fields` can be reused in other objects. */
export type ObjectSchema<F extends Fields> = Schema<ObjectType<F>, ObjectEncoded<F>> & { readonly fields: F }
