import { describe, expect, it } from "vitest"

import { Schema } from "../index.ts"

const accepts = (schema: Schema.Any, value: unknown) => Schema.decode(schema, value)._tag === "Ok"

describe("string checks", () => {
  it.each<[string, Schema.Step<string, string>, ReadonlyArray<string>, ReadonlyArray<string>]>([
    ["minLength", Schema.minLength(2), ["ab", "abc"], ["a"]],
    ["maxLength", Schema.maxLength(2), ["", "ab"], ["abc"]],
    ["length", Schema.length(2), ["ab"], ["a", "abc"]],
    ["pattern", Schema.pattern(/^\d+$/gu), ["12", "12"], ["1a"]],
    ["email", Schema.email(), ["ada@example.com", "a.b+c@mail.example.org"], ["ada", "ada@", "@example.com"]],
    ["url", Schema.url(), ["https://example.com/a?b=1"], ["example.com", "/relative"]],
    ["uuid", Schema.uuid(), ["123e4567-e89b-12d3-a456-426614174000"], ["123e4567e89b12d3a456426614174000"]],
    ["isoDate", Schema.isoDate(), ["2024-02-29"], ["2023-02-29", "2024-13-01", "2024-1-01"]],
    [
      "isoDateTime",
      Schema.isoDateTime(),
      ["2024-02-29T23:59:59Z", "2024-02-29T10:00:00.123+02:00"],
      ["2024-02-29T10:00:00", "2024-02-29T24:00:00Z", "2024-02-30T10:00:00Z"],
    ],
  ])("%s", (_, step, valid, invalid) => {
    const schema = Schema.pipe(Schema.string(), step)

    for (const value of valid) expect(accepts(schema, value)).toBe(true)
    for (const value of invalid) expect(accepts(schema, value)).toBe(false)
  })
})

describe("number checks", () => {
  it("min, max and integer", () => {
    const Percent = Schema.pipe(Schema.number(), Schema.integer(), Schema.min(0), Schema.max(100))

    expect([0, 50, 100].map((value) => accepts(Percent, value))).toEqual([true, true, true])
    expect([-1, 101, 1.5].map((value) => accepts(Percent, value))).toEqual([false, false, false])
  })
})

describe("array checks", () => {
  it("length checks apply to arrays", () => {
    const Pair = Schema.pipe(Schema.array(Schema.number()), Schema.length(2))

    expect(accepts(Pair, [1, 2])).toBe(true)
    expect(accepts(Pair, [1])).toBe(false)
  })
})
