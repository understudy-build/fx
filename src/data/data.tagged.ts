import { createEqualsMethod, createHashMethod } from "../equality/equality.ts"
import type { Discriminator } from "../shared/discriminator.types.ts"
import { DataContractError } from "./data.contract-error.ts"
import { assertStructuralRecord, ownStructuralValue } from "./data.structural-value.ts"
import type { TaggedConstructor, TaggedPayload, TaggedValue } from "./data.types.ts"

/**
 * Create a tagged value constructor.
 *
 * Write the tag first, then the payload type. Values are recursively copied,
 * frozen, and get structural equality through the constructor's `equals()` and
 * `hash()`. They are not validated; use `Schema.tagged` at runtime boundaries.
 *
 * @param tag - The _tag discriminator value
 * @returns A function that takes the payload type and returns a constructor with `is()`, `isTag()`, `equals()`, and `hash()`
 *
 * @see {@link struct} for untagged struct values
 *
 * @example
 * ```ts
 * const Person = tagged("Person")<{ name: string; age: number }>()
 *
 * const alice = Person({ name: "Alice", age: 30 })
 * // => { _tag: "Person", name: "Alice", age: 30 }
 *
 * Person.equals(alice, Person({ name: "Alice", age: 30 })) // true
 * Person.is(alice) // true
 * Person.isTag(unknownValue) // checks only the discriminator
 *
 * // Type guard usage
 * if (Person.is(entityUnion)) {
 *   console.log(entityUnion.name) // narrowed from an existing tagged union
 * }
 *
 * // Values are frozen (immutable)
 * alice.name = "Bob" // TypeError
 * ```
 */
export function tagged<const Tag extends string>(tag: Tag): <T extends TaggedPayload>() => TaggedConstructor<Tag, T> {
  return <T extends TaggedPayload>(): TaggedConstructor<Tag, T> => {
    type Output = TaggedValue<Tag, T>

    const constructor = (input: T): Output => {
      assertStructuralRecord(input, "Data.tagged()")

      if (Object.hasOwn(input, "_tag")) {
        throw new DataContractError({
          reason: "UnsupportedProperty",
          path: ["_tag"],
          description: "Data.tagged() exclusively owns the _tag discriminator.",
        })
      }

      const value = ownStructuralValue(input, false)
      Object.defineProperty(value, "_tag", {
        value: tag,
        enumerable: true,
        writable: false,
        configurable: false,
      })
      return Object.freeze(value) as Output
    }

    constructor.isTag = (value: unknown): value is Discriminator<Tag> => {
      if (typeof value !== "object" || value === null) return false
      const descriptor = Object.getOwnPropertyDescriptor(value, "_tag")
      return descriptor !== undefined && "value" in descriptor && descriptor.value === tag
    }

    constructor.is = <Union extends Discriminator>(value: Union): value is Extract<Union, Discriminator<Tag>> =>
      constructor.isTag(value)

    constructor.equals = createEqualsMethod<Tag, T>(tag)
    constructor.hash = createHashMethod<Tag, T>(tag)
    constructor._tag = tag

    return constructor
  }
}
