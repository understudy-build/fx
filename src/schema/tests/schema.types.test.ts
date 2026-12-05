import type { StandardSchemaV1 } from "@standard-schema/spec"
import { expectTypeOf, it } from "vitest"

import type { Result } from "../../result/result.types.ts"
import { Schema } from "../index.ts"

const User = Schema.object({
  name: Schema.pipe(Schema.string(), Schema.minLength(1)),
  role: Schema.literal("admin", "member"),
  tags: Schema.array(Schema.string()),
  nickname: Schema.optional(Schema.string()),
  theme: Schema.optional(Schema.literal("light", "dark"), { default: () => "light" as const }),
  manager: Schema.nullable(Schema.string()),
})

it("maps optional and defaulted fields on each side", () => {
  expectTypeOf<Schema.Type<typeof User>>().toEqualTypeOf<{
    readonly name: string
    readonly role: "admin" | "member"
    readonly tags: ReadonlyArray<string>
    readonly theme: "light" | "dark"
    readonly manager: string | null
    readonly nickname?: string
  }>()
  expectTypeOf<Schema.Encoded<typeof User>>().toEqualTypeOf<{
    readonly name: string
    readonly role: "admin" | "member"
    readonly tags: ReadonlyArray<string>
    readonly manager: string | null
    readonly nickname?: string
    readonly theme?: "light" | "dark"
  }>()
})

it("keeps the base type through checks", () => {
  const Port = Schema.pipe(Schema.number(), Schema.integer(), Schema.min(1), Schema.max(65_535))

  expectTypeOf(Port).toEqualTypeOf<Schema.Schema<number, number>>()
  expectTypeOf(Schema.pipe(Schema.literal("a", "b"), Schema.minLength(1))).toEqualTypeOf<Schema.Schema<"a" | "b">>()
})

it("rejects checks that do not fit the value", () => {
  // @ts-expect-error minLength needs a value with a length
  Schema.pipe(Schema.number(), Schema.minLength(1))
  // @ts-expect-error email needs a string
  Schema.pipe(Schema.number(), Schema.email())
  // @ts-expect-error min needs a number
  Schema.pipe(Schema.string(), Schema.min(1))
  expectTypeOf(Schema.email<string>()).not.toExtend<Schema.Step<number, number>>()
  expectTypeOf(Schema.min<number>(1)).not.toExtend<Schema.Step<string, string>>()
})

it("types a custom check's predicate from the pipe", () => {
  Schema.pipe(
    Schema.number(),
    Schema.check("even", (value) => {
      expectTypeOf(value).toEqualTypeOf<number>()
      return value % 2 === 0
    }),
  )
})

it("decodes unknown input and encodes typed values", () => {
  expectTypeOf(Schema.decode(User, {} as unknown)).toEqualTypeOf<Result<Schema.Type<typeof User>, Schema.Error>>()
  expectTypeOf(Schema.decode(User)).toEqualTypeOf<(input: unknown) => Result<Schema.Type<typeof User>, Schema.Error>>()
  expectTypeOf(Schema.encode(User)).parameter(0).toEqualTypeOf<Schema.Type<typeof User>>()
  // @ts-expect-error encode takes the decoded type
  Schema.encode(User, { name: 1 })
})

it("narrows with is", () => {
  const value: unknown = undefined
  const narrowed = Schema.is(Schema.array(Schema.number()), value) ? value : undefined
  expectTypeOf(narrowed).toEqualTypeOf<ReadonlyArray<number> | undefined>()
})

it("makes literal record keys optional", () => {
  const Scores = Schema.record(Schema.literal("ada", "alan"), Schema.number())

  expectTypeOf<Schema.Type<typeof Scores>>().toEqualTypeOf<{ readonly ada?: number; readonly alan?: number }>()
  expectTypeOf<
    Schema.Type<ReturnType<typeof Schema.record<Schema.Schema<string>, Schema.Schema<number>>>>
  >().toEqualTypeOf<Readonly<Record<string, number>>>()
})

it("accepts fx schemas only", () => {
  const foreign = {} as StandardSchemaV1<string, string>
  const typeOnly = () => {
    // @ts-expect-error foreign Standard Schemas are not fx schemas
    Schema.decode(foreign, "x")
    // @ts-expect-error object fields must be fx schemas
    Schema.object({ name: foreign })
  }
  expectTypeOf(typeOnly).toBeFunction()
})

it("exposes fx schemas as Standard Schemas", () => {
  expectTypeOf(User).toExtend<StandardSchemaV1<Schema.Encoded<typeof User>, Schema.Type<typeof User>>>()
})
