import { expectTypeOf, it } from "vitest"

import { Data } from "../index.ts"

class NotFoundError extends Data.TaggedError("NotFoundError")<{ readonly id: string }> {}
class ValidationError extends Data.TaggedError("ValidationError")<{ readonly field: string }> {}

const fromUnknown = (value: unknown): NotFoundError | undefined => (NotFoundError.is(value) ? value : undefined)
const failure = new ValidationError({ field: "email" }) as NotFoundError | ValidationError
const fromUnion = ValidationError.is(failure) ? failure.field : failure.id
const nameOf = (value: unknown): string | undefined => (Data.TaggedError.is(value) ? value.toJSON().name : undefined)

it("rejects payloads that declare a reserved key or a non-string message", () => {
  class Retagged extends Data.TaggedError("Retagged")<{ _tag: string }> {}
  class Renamed extends Data.TaggedError("Renamed")<{ name: string }> {}
  class Reserialized extends Data.TaggedError("Reserialized")<{ toJSON: () => string }> {}
  class NumericMessage extends Data.TaggedError("NumericMessage")<{ message: number }> {}

  const construct = (): ReadonlyArray<Error> => [
    // @ts-expect-error a payload cannot own the discriminator
    new Retagged({ _tag: "Other" }),
    // @ts-expect-error a payload cannot own the name
    new Renamed({ name: "Other" }),
    // @ts-expect-error a payload cannot replace serialization
    new Reserialized({ toJSON: () => "" }),
    // @ts-expect-error a payload message must be a string
    new NumericMessage({ message: 42 }),
  ]

  expectTypeOf(construct).returns.toEqualTypeOf<ReadonlyArray<Error>>()
})

it("accepts payloads with a string message and any cause", () => {
  class QueryFailed extends Data.TaggedError("QueryFailed")<{
    readonly message: string
    readonly cause: unknown
  }> {}
  class MaybeDescribed extends Data.TaggedError("MaybeDescribed")<{ readonly message?: string }> {}

  const error = new QueryFailed({ message: "orders lookup failed", cause: new Error("refused") })

  expectTypeOf(error.message).toEqualTypeOf<string>()
  expectTypeOf(error.cause).toEqualTypeOf<unknown>()
  expectTypeOf(new MaybeDescribed({})).toExtend<Data.AnyTaggedError>()
})

it("types toJSON as the serialized envelope", () => {
  const json = new NotFoundError({ id: "123" }).toJSON()

  expectTypeOf(json).toEqualTypeOf<Data.SerializedTaggedError>()
  expectTypeOf(json).toHaveProperty("_tag").toBeString()
  expectTypeOf(json.stack).toEqualTypeOf<string | undefined>()
  expectTypeOf(json["id"]).toBeUnknown()
})

it("narrows to one class with the static is", () => {
  expectTypeOf(fromUnknown).returns.toEqualTypeOf<NotFoundError | undefined>()
  expectTypeOf(fromUnion).toBeString()
})

it("narrows to any tagged error with Data.TaggedError.is", () => {
  expectTypeOf(nameOf).returns.toEqualTypeOf<string | undefined>()
  expectTypeOf<Data.AnyTaggedError>().toExtend<Error>()
})
