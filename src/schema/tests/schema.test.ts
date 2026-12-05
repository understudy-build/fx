import { describe, expect, it } from "vitest"

import { Schema } from "../index.ts"

const User = Schema.object({
  name: Schema.pipe(Schema.string(), Schema.minLength(1)),
  email: Schema.pipe(Schema.string(), Schema.email()),
  age: Schema.pipe(Schema.number(), Schema.integer(), Schema.min(0)),
  tags: Schema.array(Schema.string()),
  nickname: Schema.optional(Schema.string()),
  role: Schema.optional(Schema.literal("admin", "member"), { default: () => "member" as const }),
})

/** A valid wire user; each test overrides only the fields it asserts on. */
const user = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: "Ada",
  email: "ada@example.com",
  age: 36,
  tags: ["math"],
  ...overrides,
})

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

describe("Schema.decode", () => {
  it("decodes a valid value and fills defaults", () => {
    expect(decoded(User, user())).toEqual({
      name: "Ada",
      email: "ada@example.com",
      age: 36,
      tags: ["math"],
      role: "member",
    })
  })

  it("fails with a SchemaError that lists every issue with its path", () => {
    const result = Schema.decode(User, user({ name: "", age: 1.5, tags: ["ok", 3] }))

    expect(result._tag === "Err" && result.error).toBeInstanceOf(Schema.Error)
    expect(result._tag === "Err" && result.error.issues).toEqual([
      { _tag: "Check", path: ["name"], check: "minLength", params: { min: 1 } },
      { _tag: "Check", path: ["age"], check: "integer", params: {} },
      { _tag: "Mismatch", path: ["tags", 1], expected: ["string"], literals: [], received: "number" },
    ])
  })

  it("keeps running checks after one fails, but not after a mismatch", () => {
    const Code = Schema.pipe(Schema.string(), Schema.minLength(4), Schema.pattern(/^\d+$/u))

    expect(issues(Code, "ab").map((issue) => issue._tag === "Check" && issue.check)).toEqual(["minLength", "pattern"])
    expect(issues(Code, 12)).toEqual([
      { _tag: "Mismatch", path: [], expected: ["string"], literals: [], received: "number" },
    ])
  })

  it("rejects non-finite numbers and names them", () => {
    expect(issues(Schema.number(), Number.NaN).map(Schema.message)).toEqual(["Expected number, received NaN"])
    expect(issues(Schema.number(), Number.NEGATIVE_INFINITY).map(Schema.message)).toEqual([
      "Expected number, received -Infinity",
    ])
  })

  it("reports the accepted literals", () => {
    expect(issues(Schema.literal("admin", "member"), "owner")).toEqual([
      { _tag: "Mismatch", path: [], expected: [], literals: ["admin", "member"], received: "string" },
    ])
  })

  it("adds null to the expected kinds of a nullable schema", () => {
    expect(issues(Schema.nullable(Schema.string()), 1)).toEqual([
      { _tag: "Mismatch", path: [], expected: ["string", "null"], literals: [], received: "number" },
    ])
    expect(decoded(Schema.nullable(Schema.string()), null)).toBeNull()
  })

  it("reports a missing required key", () => {
    const { email: _, ...input } = user()

    expect(issues(User, input)).toEqual([{ _tag: "Missing", path: ["email"] }])
  })

  it("accepts an absent optional key but not undefined", () => {
    expect(Schema.decode(User, user())._tag).toBe("Ok")
    expect(issues(User, user({ nickname: undefined }))).toEqual([
      { _tag: "Mismatch", path: ["nickname"], expected: ["string"], literals: [], received: "undefined" },
    ])
  })

  it("strips unknown keys by default", () => {
    const result = Schema.decode(User, user({ admin: true }))

    expect(result._tag === "Ok" && Object.keys(result.value)).not.toContain("admin")
  })

  it("reports unknown keys with { unknown: 'reject' }", () => {
    const Strict = Schema.object({ id: Schema.string() }, { unknown: "reject" })

    expect(issues(Strict, { id: "1", admin: true })).toEqual([{ _tag: "Unexpected", path: ["admin"] }])
  })

  it("decodes records and skips keys that reach Object.prototype", () => {
    const Scores = Schema.record(Schema.string(), Schema.number())
    const input = JSON.parse('{"ada": 1, "__proto__": {"polluted": true}}')
    const value = decoded(Scores, input)

    expect(value).toEqual({ ada: 1 })
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype)
  })

  it("reports a custom check by name", () => {
    const Even = Schema.pipe(
      Schema.number(),
      Schema.check("even", (value) => value % 2 === 0),
    )

    expect(issues(Even, 3)).toEqual([{ _tag: "Custom", path: [], name: "even" }])
  })

  it("rethrows a throwing check as a defect", () => {
    const Broken = Schema.pipe(
      Schema.string(),
      Schema.check("broken", () => {
        throw new Error("bug")
      }),
    )

    expect(() => Schema.decode(Broken, "x")).toThrow("bug")
  })

  it("returns a reusable decoder when the input is omitted", () => {
    const decodeTags = Schema.decode(Schema.array(Schema.string()))

    expect(decodeTags(["a"])._tag).toBe("Ok")
    expect(decodeTags([1])._tag).toBe("Err")
  })
})

describe("Schema.encode", () => {
  it("writes defaulted keys and strips unknown keys", () => {
    const typed = Schema.decode(User, user())
    if (typed._tag === "Err") throw typed.error
    const value = { ...typed.value, extra: 1 }
    const result = Schema.encode(User, value)

    expect(result._tag === "Ok" && result.value).toEqual({
      name: "Ada",
      email: "ada@example.com",
      age: 36,
      tags: ["math"],
      role: "member",
    })
  })

  it("validates the typed value with the same checks", () => {
    const Port = Schema.pipe(Schema.number(), Schema.integer(), Schema.max(65_535))
    const result = Schema.encode(Port, 70_000)

    expect(result._tag === "Err" && result.error.issues).toEqual([
      { _tag: "Check", path: [], check: "max", params: { max: 65_535 } },
    ])
  })

  it("reports a defaulted key missing from the typed value", () => {
    const Settings = Schema.object({ theme: Schema.optional(Schema.string(), { default: () => "light" }) })
    // A cast is the only way to build this value; encode still catches it.
    const result = Schema.encode(Settings, {} as Schema.Type<typeof Settings>)

    expect(result._tag === "Err" && result.error.issues).toEqual([{ _tag: "Missing", path: ["theme"] }])
  })
})

describe("Schema.is and Schema.refine", () => {
  it("checks a value in place", () => {
    const Tags = Schema.array(Schema.pipe(Schema.string(), Schema.minLength(1)))

    expect(Schema.is(Tags, ["a"])).toBe(true)
    expect(Schema.is(Tags, [""])).toBe(false)
    expect(Schema.is(Tags)(null)).toBe(false)
  })

  it("keeps the value's existing shape when filtering", () => {
    const Admin = Schema.object({ role: Schema.literal("admin") })
    const people = [
      { name: "Ada", role: "admin" as const },
      { name: "Alan", role: "member" as const },
    ]

    expect(people.filter(Schema.refine(Admin)).map((person) => person.name)).toEqual(["Ada"])
  })
})

describe("Standard Schema", () => {
  it("validates with English messages and paths", () => {
    const result = User["~standard"].validate(user({ age: -1 }))

    expect(result).toEqual({ issues: [{ message: "Expected at least 0", path: ["age"] }] })
  })
})

describe("Schema.message", () => {
  it.each<[Schema.Issue, string]>([
    [
      { _tag: "Mismatch", path: [], expected: ["string", "null"], literals: [], received: "number" },
      "Expected string | null, received number",
    ],
    [
      { _tag: "Mismatch", path: [], expected: [], literals: ["a", 1], received: "boolean" },
      'Expected "a" | 1, received boolean',
    ],
    [{ _tag: "Missing", path: ["id"] }, "Missing required key"],
    [{ _tag: "Unexpected", path: ["id"] }, "Unexpected key"],
    [{ _tag: "Check", path: [], check: "minLength", params: { min: 2 } }, "Expected a length of at least 2"],
    [{ _tag: "Custom", path: [], name: "even" }, 'Failed check "even"'],
    [{ _tag: "Union", path: [], variants: [] }, "Expected one of the union variants"],
  ])("describes %j", (issue, text) => {
    expect(Schema.message(issue)).toBe(text)
  })
})

describe("Schema.message for issues from elsewhere", () => {
  it("words a check this process never built", () => {
    expect(Schema.message({ _tag: "Check", path: [], check: "isoDate", params: {} })).toBe(
      "Expected an ISO date (YYYY-MM-DD)",
    )
  })
})
