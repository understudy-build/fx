import { expectTypeOf, it } from "vitest"

import { Data } from "../index.ts"

it("preserves literal tags through construction and exhaustive matching", () => {
  const Person = Data.tagged("Person")<{ name: string }>()
  const Company = Data.tagged("Company")<{ legalName: string }>()
  const person = Person({ name: "Alice" })

  expectTypeOf(person._tag).toEqualTypeOf<"Person">()

  type Entity = ReturnType<typeof Person> | ReturnType<typeof Company>
  const describe = (entity: Entity): string =>
    Data.match(entity, {
      Person: (value) => value.name,
      Company: (value) => value.legalName,
    })

  expectTypeOf(describe).returns.toBeString()
})

it("separates unknown tag checks from trusted-union narrowing", () => {
  const Person = Data.tagged("Person")<{ name: string }>()
  const Company = Data.tagged("Company")<{ legalName: string }>()
  type Entity = ReturnType<typeof Person> | ReturnType<typeof Company>

  const narrow = (entity: Entity): string => {
    if (Person.is(entity)) {
      expectTypeOf(entity).toEqualTypeOf<ReturnType<typeof Person>>()
      return entity.name
    }
    return entity.legalName
  }

  const unknownValue: unknown = { _tag: "Person" }
  expectTypeOf(Person.isTag(unknownValue)).toBeBoolean()
  // @ts-expect-error is() only narrows an already-typed tagged union
  Person.is(unknownValue)
  expectTypeOf(narrow).returns.toBeString()
})

it("prevents payloads from owning the discriminator", () => {
  // @ts-expect-error tagged payloads cannot declare _tag
  Data.tagged("Person")<{ _tag: "Other"; name: string }>()

  expectTypeOf<{ _tag: "Other"; name: string }>().not.toExtend<Data.TaggedPayload>()
})

it("restricts constructors to the supported structural domain", () => {
  const verifyRejectedTypes = (): void => {
    // @ts-expect-error Date is outside the structural value domain
    Data.struct({ createdAt: new Date() })
    // @ts-expect-error functions are outside the structural value domain
    Data.array([() => undefined])
    // @ts-expect-error symbols are outside the structural value domain
    Data.tuple(Symbol("value"))
  }

  expectTypeOf(verifyRejectedTypes).returns.toBeVoid()
})
