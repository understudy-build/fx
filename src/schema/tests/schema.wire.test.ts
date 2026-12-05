import { describe, expect, it } from "vitest"

import { Schema } from "../index.ts"

describe("Schema.jsonSchema", () => {
  it("describes an object's wire side", () => {
    const User = Schema.object(
      {
        id: Schema.pipe(Schema.string(), Schema.uuid()),
        name: Schema.pipe(Schema.string(), Schema.minLength(1), Schema.maxLength(100)),
        age: Schema.pipe(Schema.number(), Schema.integer(), Schema.min(0)),
        tags: Schema.pipe(Schema.array(Schema.string()), Schema.maxLength(10)),
        role: Schema.optional(Schema.literal("admin", "member"), { default: () => "member" as const }),
        nickname: Schema.optional(Schema.nullable(Schema.string())),
        createdAt: Schema.date(),
      },
      { unknown: "reject" },
    )

    expect(Schema.jsonSchema(User)).toEqual({
      type: "object",
      properties: {
        id: { type: "string", format: "uuid" },
        name: { type: "string", minLength: 1, maxLength: 100 },
        age: { type: "integer", minimum: 0 },
        tags: { type: "array", items: { type: "string" }, maxItems: 10 },
        role: { enum: ["admin", "member"], default: "member" },
        nickname: { type: ["string", "null"] },
        createdAt: { type: "string", format: "date-time" },
      },
      required: ["id", "name", "age", "tags", "createdAt"],
      additionalProperties: false,
    })
  })

  it("documents checks before a transform only, and annotations anywhere", () => {
    const Cents = Schema.pipe(
      Schema.number(),
      Schema.min(0),
      Schema.meta({ examples: [12.5] }),
      Schema.transform({ decode: (euros) => Math.round(euros * 100), encode: (cents) => cents / 100 }),
      Schema.max(100_000),
      Schema.meta({ title: "Price", description: "Euros on the wire" }),
    )

    expect(Schema.jsonSchema(Cents)).toEqual({
      type: "number",
      minimum: 0,
      examples: [12.5],
      title: "Price",
      description: "Euros on the wire",
    })
  })

  it("describes unions, tagged values, records and JSON text", () => {
    const Card = Schema.tagged("Card", { last4: Schema.string() })
    const Transfer = Schema.tagged("Transfer", { reference: Schema.string() })

    expect(Schema.jsonSchema(Schema.union(Card, Transfer))).toEqual({
      anyOf: [
        {
          type: "object",
          properties: { last4: { type: "string" }, _tag: { const: "Card" } },
          required: ["last4", "_tag"],
        },
        {
          type: "object",
          properties: { reference: { type: "string" }, _tag: { const: "Transfer" } },
          required: ["reference", "_tag"],
        },
      ],
    })
    expect(Schema.jsonSchema(Schema.record(Schema.string(), Schema.number()))).toEqual({
      type: "object",
      additionalProperties: { type: "number" },
    })
    expect(Schema.jsonSchema(Schema.json(Schema.boolean()))).toEqual({
      type: "string",
      contentMediaType: "application/json",
      contentSchema: { type: "boolean" },
    })
  })

  it("adds null to literals and to composite schemas", () => {
    expect(Schema.jsonSchema(Schema.nullable(Schema.literal("a")))).toEqual({ enum: ["a", null] })
    expect(Schema.jsonSchema(Schema.nullable(Schema.union(Schema.string(), Schema.number())))).toEqual({
      anyOf: [{ anyOf: [{ type: "string" }, { type: "number" }] }, { type: "null" }],
    })
  })
})

describe("Schema.coerce", () => {
  const Query = Schema.object({
    page: Schema.pipe(Schema.number(), Schema.integer(), Schema.min(1)),
    archived: Schema.boolean(),
    tags: Schema.array(Schema.string()),
    ids: Schema.array(Schema.number()),
    search: Schema.optional(Schema.string()),
    size: Schema.literal(10, 50),
    id: Schema.union(Schema.string(), Schema.number()),
  })

  it("converts strings to the numbers and booleans the schema expects", () => {
    const raw = { page: "2", archived: "false", tags: "a", ids: ["1", "2"], search: "42", size: "50", id: "7" }

    expect(Schema.decode(Query, Schema.coerce(Query, raw))).toMatchObject({
      _tag: "Ok",
      value: { page: 2, archived: false, tags: ["a"], ids: [1, 2], search: "42", size: 50, id: "7" },
    })
  })

  it("leaves strings outside the number grammar for decode to report", () => {
    const raw = { page: " 1", archived: "yes", tags: [], ids: ["0x10"], size: "", id: "x" }
    const result = Schema.decode(Query, Schema.coerce(Query, raw))

    expect(result._tag === "Err" && result.error.issues.map((issue) => issue.path)).toEqual([
      ["page"],
      ["archived"],
      ["ids", 0],
      ["size"],
    ])
  })

  it("dispatches a union on its converted discriminator", () => {
    const Filter = Schema.union(
      Schema.object({ kind: Schema.literal(1), min: Schema.number() }),
      Schema.object({ kind: Schema.literal(2), flag: Schema.boolean() }),
    )

    expect(Schema.coerce(Filter, { kind: "2", flag: "true" })).toEqual({ kind: 2, flag: true })
  })

  it("returns a reusable converter", () => {
    expect(Schema.coerce(Schema.number())("3")).toBe(3)
  })
})
