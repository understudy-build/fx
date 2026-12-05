import type { Fx } from "../fx/fx.types.ts"

/**
 * Payload keys a tagged error owns: `_tag` and `name` carry its identity and
 * `toJSON` its serialization, so a payload cannot shadow them.
 */
type ReservedPayloadKeys = "_tag" | "name" | "toJSON"

/**
 * The payload when it declares no reserved key and any `message` is a string,
 * otherwise `never`, so the constructor call that passes it fails to compile.
 */
type ValidPayload<Data extends object> = [keyof Data & ReservedPayloadKeys] extends [never]
  ? "message" extends keyof Data
    ? Data["message" & keyof Data] extends string | undefined
      ? Data
      : never
    : Data
  : never

/** Constructor arguments: none for an empty payload, otherwise the payload. */
type PayloadArgs<Data extends object> = keyof Data extends never ? [] : [data: ValidPayload<Data>]

/**
 * The JSON shape `toJSON` produces: identity, message, stack, every payload
 * field, and the cause serialized recursively.
 */
export type SerializedTaggedError = {
  readonly _tag: string
  readonly name: string
  readonly message: string
  readonly stack?: string
  readonly cause?: unknown
  readonly [field: string]: unknown
}

// oxlint-disable-next-line typescript/consistent-type-definitions -- A type alias fails here with TS2456: the core passes TaggedErrorInstance, which contains the core, as an Fx type argument, and only an interface defers that cycle.
export interface TaggedErrorCore<Tag extends string, Data extends object = object>
  extends Error, Fx<never, TaggedErrorInstance<Tag, Data>, never> {
  readonly _tag: Tag
  /** Serialize the error without losing its tag, payload, stack, or cause chain. */
  toJSON(): SerializedTaggedError
  [Symbol.iterator](): Generator<TaggedErrorInstance<Tag, Data>, never, unknown>
}

/**
 * Type for instances created by the TaggedError class factory.
 * Extends Error and includes the tag, data, Fx protocol, and Yieldable protocol.
 * When yielded, yields itself as an Fx type for proper inference.
 *
 * @template Tag - The error tag (discriminator string)
 * @template Data - Additional error data (optional)
 */
export type TaggedErrorInstance<Tag extends string, Data extends object = object> = TaggedErrorCore<Tag, Data> &
  Readonly<Data>

/**
 * Any error built by `Data.TaggedError`, as `Data.TaggedError.is` checks it:
 * an `Error` with a string `_tag` and a `toJSON` method.
 */
export type AnyTaggedError = Error & {
  readonly _tag: string
  toJSON(): SerializedTaggedError
}

type AbstractConstructor = abstract new (...args: never[]) => object

/**
 * Public constructor shape for tagged error classes with a fixed payload.
 *
 * @template Tag - The error tag (discriminator string)
 * @template Data - Additional error data (optional)
 */
export type TaggedErrorClass<Tag extends string, Data extends object = object> = {
  new (...args: PayloadArgs<Data>): TaggedErrorInstance<Tag, Data>
  readonly _tag: Tag
  /** Check whether a value is an instance of this class, narrowing it to the class's instance type. */
  is<C extends AbstractConstructor>(this: C, value: unknown): value is InstanceType<C>
}

/**
 * Extract the `_tag` literal from a tagged error class or instance.
 */
export type TagOf<T> = T extends { readonly _tag: infer Tag extends string } ? Tag : never

/**
 * Extract the readonly payload fields from a tagged error instance.
 */
export type PayloadOf<T> =
  T extends TaggedErrorInstance<string, infer Payload>
    ? Readonly<Payload>
    : T extends TaggedErrorClass<string, infer Payload>
      ? Readonly<Payload>
      : never

/**
 * Type for the class returned by TaggedError factory.
 * Supports the Effect-style curried syntax: `TaggedError("Tag")<{ data }>` and `TaggedError("Tag")`
 *
 * @template Tag - The error tag (discriminator string)
 */
export type TaggedErrorFactory<Tag extends string> = TaggedErrorClass<Tag> & {
  new <Data extends object = object>(...args: PayloadArgs<Data>): TaggedErrorInstance<Tag, Data>
}
