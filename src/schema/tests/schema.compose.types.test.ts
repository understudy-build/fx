import { expectTypeOf, it } from "vitest"

import type { Branded } from "../../brand/brand.types.ts"
import type { StructValue } from "../../data/data.types.ts"
import type { Result } from "../../result/result.types.ts"
import { Schema } from "../index.ts"

it("infers a transform's input from the pipe and its output from decode", () => {
  const Length = Schema.pipe(
    Schema.string(),
    Schema.transform({
      decode: (value) => {
        expectTypeOf(value).toEqualTypeOf<string>()
        return value.length
      },
      encode: (length) => "x".repeat(length),
    }),
    Schema.min(1),
  )

  expectTypeOf(Length).toEqualTypeOf<Schema.Schema<number, string>>()
})

it("brands the decoded type only", () => {
  const Email = Schema.pipe(Schema.string(), Schema.email(), Schema.brand("Email"))

  expectTypeOf<Schema.Type<typeof Email>>().toEqualTypeOf<Branded<string, "Email">>()
  expectTypeOf<Schema.Encoded<typeof Email>>().toEqualTypeOf<string>()
})

it("types date and json by side", () => {
  expectTypeOf(Schema.date()).toEqualTypeOf<Schema.Schema<Date, string>>()
  expectTypeOf(Schema.json(Schema.array(Schema.number()))).toEqualTypeOf<Schema.Schema<ReadonlyArray<number>, string>>()
})

it("rejects is and refine on schemas whose sides differ", () => {
  const typeOnly = () => {
    // @ts-expect-error a Date is not its ISO string
    Schema.is(Schema.date(), new Date())
    // @ts-expect-error guards never run transforms
    Schema.refine(Schema.json(Schema.number()))
  }
  expectTypeOf(typeOnly).toBeFunction()
})

const Card = Schema.tagged("Card", { last4: Schema.string() })
const Transfer = Schema.tagged("Transfer", { reference: Schema.string() })

it("types tagged values, their wire form and their constructor", () => {
  expectTypeOf<Schema.Type<typeof Card>>().toEqualTypeOf<{ readonly last4: string; readonly _tag: "Card" }>()
  expectTypeOf<Schema.Encoded<typeof Card>>().toEqualTypeOf<{ readonly last4: string; readonly _tag: "Card" }>()
  expectTypeOf(Card).parameter(0).toEqualTypeOf<{ readonly last4: string }>()
  expectTypeOf(Card({ last4: "4242" })).toEqualTypeOf<Result<Schema.Type<typeof Card>, Schema.Error>>()
})

it("unions the variants on both sides", () => {
  const Payment = Schema.union(Card, Transfer)

  expectTypeOf<Schema.Type<typeof Payment>>().toEqualTypeOf<
    { readonly last4: string; readonly _tag: "Card" } | { readonly reference: string; readonly _tag: "Transfer" }
  >()
  expectTypeOf(Schema.union(Schema.string(), Schema.number())).toEqualTypeOf<Schema.Schema<string | number>>()
})

it("types struct values with equals and hash", () => {
  const Filters = Schema.struct({ query: Schema.string() })

  expectTypeOf<Schema.Type<typeof Filters>>().toEqualTypeOf<StructValue<{ readonly query: string }>>()
})

it("rejects fields that Data cannot hold", () => {
  const typeOnly = () => {
    // @ts-expect-error a Date is not a structural value
    Schema.struct({ at: Schema.date() })
    // @ts-expect-error tagged owns _tag
    Schema.tagged("Card", { _tag: Schema.string() })
  }
  expectTypeOf(typeOnly).toBeFunction()
})

it("types pick, omit and partial from the fields", () => {
  const User = Schema.object({
    id: Schema.string(),
    name: Schema.string(),
    role: Schema.optional(Schema.string(), { default: () => "member" }),
  })

  expectTypeOf<Schema.Type<ReturnType<typeof pickName>>>().toEqualTypeOf<{ readonly name: string }>()
  expectTypeOf<Schema.Type<ReturnType<typeof withoutId>>>().toEqualTypeOf<{
    readonly name: string
    readonly role: string
  }>()
  expectTypeOf<Schema.Type<ReturnType<typeof update>>>().toEqualTypeOf<{
    readonly id?: string
    readonly name?: string
    readonly role?: string
  }>()

  function pickName() {
    return Schema.pick(User, ["name"])
  }
  function withoutId() {
    return Schema.omit(User, ["id"])
  }
  function update() {
    return Schema.partial(User)
  }

  const typeOnly = () => {
    // @ts-expect-error unknown key
    Schema.pick(User, ["email"])
  }
  expectTypeOf(typeOnly).toBeFunction()
})
