import type { Fx } from "../fx/fx.types.ts"

// oxlint-disable-next-line typescript/consistent-type-definitions -- A type alias fails here with TS2456: the core passes TaggedErrorInstance, which contains the core, as an Fx type argument, and only an interface defers that cycle.
export interface TaggedErrorCore<Tag extends string, Data extends object = object>
  extends Error, Fx<never, TaggedErrorInstance<Tag, Data>, never> {
  readonly _tag: Tag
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
 * Public constructor shape for tagged error classes with a fixed payload.
 *
 * @template Tag - The error tag (discriminator string)
 * @template Data - Additional error data (optional)
 */
export type TaggedErrorClass<Tag extends string, Data extends object = object> = {
  new (...args: keyof Data extends never ? [] : [data: Data]): TaggedErrorInstance<Tag, Data>
  readonly _tag: Tag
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
  new <Data extends object = object>(
    ...args: keyof Data extends never ? [] : [data: Data]
  ): TaggedErrorInstance<Tag, Data>
}
