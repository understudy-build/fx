import { describe, expect, it } from "vitest"

import { Data } from "../../data/index.ts"
import { Schema } from "../index.ts"

const decoded = (schema: Schema.Any, input: unknown): unknown => {
  const result = Schema.decode(schema, input)
  if (result._tag === "Err") throw result.error
  return result.value
}

const issues = (schema: Schema.Any, input: unknown) => {
  const result = Schema.decode(schema, input)
  if (result._tag === "Ok") throw new Error("Expected the schema to reject the input")
  return result.error.issues
}

const encoded = <S extends Schema.Any>(schema: S, value: Schema.Type<S>): unknown => {
  const result = Schema.encode(schema, value)
  if (result._tag === "Err") throw result.error
  return result.value
}

const Card = Schema.tagged("Card", { last4: Schema.pipe(Schema.string(), Schema.length(4)) })
const Transfer = Schema.tagged("Transfer", { reference: Schema.string() })
const Payment = Schema.union(Card, Transfer)

describe("Schema.union", () => {
  it("dispatches on a shared literal key and reports the matched variant's issues", () => {
    expect(issues(Payment, { _tag: "Card", last4: "42" })).toEqual([
      { _tag: "Check", path: ["last4"], check: "length", params: { length: 4 } },
    ])
  })

  it("reports an unknown or missing discriminator", () => {
    expect(issues(Payment, { _tag: "Cash" })).toEqual([
      { _tag: "Mismatch", path: ["_tag"], expected: [], literals: ["Card", "Transfer"], received: "string" },
    ])
    expect(issues(Payment, {})).toEqual([{ _tag: "Missing", path: ["_tag"] }])
  })

  it("dispatches on any literal key, not only _tag", () => {
    const Shape = Schema.union(
      Schema.object({ type: Schema.literal("circle"), radius: Schema.number() }),
      Schema.object({ type: Schema.literal("square"), side: Schema.number() }),
    )

    expect(decoded(Shape, { type: "square", side: 2 })).toEqual({ type: "square", side: 2 })
    expect(issues(Shape, { type: "circle" })).toEqual([{ _tag: "Missing", path: ["radius"] }])
  })

  it("merges kind mismatches from every variant", () => {
    const Id = Schema.union(Schema.string(), Schema.number(), Schema.literal(true))

    expect(decoded(Id, 1)).toBe(1)
    expect(issues(Id, null)).toEqual([
      { _tag: "Mismatch", path: [], expected: ["string", "number"], literals: [true], received: "null" },
    ])
  })

  it("lists each variant's issues when they are not all kind mismatches", () => {
    const Contact = Schema.union(
      Schema.object({ email: Schema.pipe(Schema.string(), Schema.email()) }),
      Schema.object({ phone: Schema.string() }),
    )

    expect(issues(Contact, { email: "nope" })).toEqual([
      {
        _tag: "Union",
        path: [],
        variants: [
          [{ _tag: "Check", path: ["email"], check: "email", params: {} }],
          [{ _tag: "Missing", path: ["phone"] }],
        ],
      },
    ])
  })
})

describe("Schema.tagged", () => {
  it("builds frozen tagged values from typed fields", () => {
    const result = Card({ last4: "4242" })
    const card = result._tag === "Ok" ? result.value : undefined

    expect(card).toEqual({ _tag: "Card", last4: "4242" })
    expect(Object.isFrozen(card)).toBe(true)
    expect(card && Card.equals(card, { _tag: "Card", last4: "4242" })).toBe(true)
  })

  it("carries the tag on the wire", () => {
    const card = decoded(Card, { _tag: "Card", last4: "4242" })

    expect(encoded(Card, card as Schema.Type<typeof Card>)).toEqual({ _tag: "Card", last4: "4242" })
    expect(issues(Card, { last4: "4242" })).toEqual([{ _tag: "Missing", path: ["_tag"] }])
  })

  it("matches with Data.match after decoding through a union", () => {
    const payment = decoded(Payment, { _tag: "Transfer", reference: "R-1" }) as Schema.Type<typeof Payment>

    expect(Data.match(payment, { Card: () => "card", Transfer: ({ reference }) => reference })).toBe("R-1")
  })

  it("recognizes only tagged values with is", () => {
    const card = decoded(Card, { _tag: "Card", last4: "4242" })

    expect(Schema.is(Card, card)).toBe(true)
    expect(Schema.is(Card, { _tag: "Card", last4: "4242" })).toBe(false)
  })
})

describe("Schema.struct", () => {
  const Filters = Schema.struct({ query: Schema.string(), page: Schema.pipe(Schema.number(), Schema.min(1)) })

  it("builds values with structural equality", () => {
    const first = Filters({ query: "ada", page: 1 })
    const second = Filters({ query: "ada", page: 1 })

    expect(first._tag === "Ok" && second._tag === "Ok" && first.value.equals(second.value)).toBe(true)
    expect(Filters({ query: "ada", page: 0 })._tag).toBe("Err")
  })

  it("encodes to a plain record", () => {
    const value = decoded(Filters, { query: "ada", page: 2 }) as Schema.Type<typeof Filters>

    expect(Object.isFrozen(encoded(Filters, value))).toBe(false)
    expect(encoded(Filters, value)).toEqual({ query: "ada", page: 2 })
  })
})

describe("Schema.transform", () => {
  const Trimmed = Schema.pipe(
    Schema.string(),
    Schema.transform({ decode: (value) => value.trim(), encode: (value) => value }),
    Schema.minLength(1),
  )
  const Cents = Schema.pipe(
    Schema.number(),
    Schema.transform({ decode: (euros) => Math.round(euros * 100), encode: (cents) => cents / 100 }),
  )

  it("converts both ways", () => {
    expect(decoded(Cents, 12.5)).toBe(1250)
    expect(encoded(Cents, 1250)).toBe(12.5)
  })

  it("runs checks after a transform on the converted value", () => {
    expect(issues(Trimmed, "   ")).toEqual([{ _tag: "Check", path: [], check: "minLength", params: { min: 1 } }])
  })

  it("does not run a transform after a failed check", () => {
    const decode = (value: string) => {
      if (value.length < 2) throw new Error("transform ran on an invalid value")
      return value
    }
    const Guarded = Schema.pipe(
      Schema.string(),
      Schema.minLength(2),
      Schema.transform({ decode, encode: (value) => value }),
    )

    expect(issues(Guarded, "a")).toHaveLength(1)
  })
})

describe("Schema.date", () => {
  it("decodes an ISO date-time and encodes with toISOString", () => {
    const value = decoded(Schema.date(), "2024-02-29T10:00:00+02:00")

    expect(value).toEqual(new Date("2024-02-29T08:00:00.000Z"))
    expect(encoded(Schema.date(), new Date("2024-02-29T08:00:00.000Z"))).toBe("2024-02-29T08:00:00.000Z")
  })

  it("rejects invalid date-times on both sides", () => {
    expect(issues(Schema.date(), "2024-02-30T10:00:00Z")).toEqual([
      { _tag: "Check", path: [], check: "isoDateTime", params: {} },
    ])
    const result = Schema.encode(Schema.date(), new Date(Number.NaN))
    expect(result._tag === "Err" && result.error.issues).toEqual([
      { _tag: "Check", path: [], check: "isoDateTime", params: {} },
    ])
  })
})

describe("Schema.json", () => {
  const Settings = Schema.json(Schema.object({ theme: Schema.literal("light", "dark") }))

  it("decodes JSON text through the inner schema", () => {
    expect(decoded(Settings, '{"theme":"dark"}')).toEqual({ theme: "dark" })
    expect(encoded(Settings, { theme: "dark" })).toBe('{"theme":"dark"}')
  })

  it("reports invalid JSON text", () => {
    expect(issues(Settings, "{")).toEqual([{ _tag: "Check", path: [], check: "json", params: {} }])
  })
})

describe("Schema.brand", () => {
  it("leaves the value unchanged", () => {
    const Email = Schema.pipe(Schema.string(), Schema.email(), Schema.brand("Email"))

    expect(decoded(Email, "ada@example.com")).toBe("ada@example.com")
    expect(issues(Email, "ada")).toHaveLength(1)
  })
})

describe("pick, omit and partial", () => {
  const User = Schema.object(
    {
      id: Schema.string(),
      name: Schema.string(),
      role: Schema.optional(Schema.literal("admin", "member"), { default: () => "member" as const }),
    },
    { unknown: "reject" },
  )

  it("pick and omit keep the unknown-key policy", () => {
    expect(decoded(Schema.pick(User, ["name"]), { name: "Ada" })).toEqual({ name: "Ada" })
    expect(issues(Schema.omit(User, ["id"]), { name: "Ada", id: "1" })).toEqual([{ _tag: "Unexpected", path: ["id"] }])
  })

  it("partial makes every key optional and drops defaults", () => {
    expect(decoded(Schema.partial(User), {})).toEqual({})
    expect(decoded(Schema.partial(User), { name: "Ada" })).toEqual({ name: "Ada" })
  })
})
