import { describe, expect, it } from "vitest"

import { Data } from "../index.ts"

type Comparable = {
  equals(other: never): boolean
  hash(): number
}

const contractError = (reason: Data.ContractErrorReason, path: ReadonlyArray<PropertyKey>) =>
  expect.objectContaining({ _tag: "DataContractError", reason, path, description: expect.stringMatching(/./u) })

describe("structural value ownership", () => {
  it("owns and deeply freezes nested records and arrays", () => {
    const input = {
      profile: {
        name: "Alice",
        scores: [1, 2],
      },
    }

    const value = Data.struct(input)
    input.profile.name = "Bob"
    input.profile.scores.push(3)

    expect(value.profile).toEqual({ name: "Alice", scores: [1, 2] })
    expect(value.profile).not.toBe(input.profile)
    expect(value.profile.scores).not.toBe(input.profile.scores)
    expect(Object.isFrozen(value)).toBe(true)
    expect(Object.isFrozen(value.profile)).toBe(true)
    expect(Object.isFrozen(value.profile.scores)).toBe(true)
  })

  it("owns nested input for tuples and arrays", () => {
    const tupleInput = { value: [1] }
    const arrayInput = { value: [2] }

    const tuple = Data.tuple(tupleInput)
    const array = Data.array([arrayInput])
    tupleInput.value.push(3)
    arrayInput.value.push(4)

    expect(tuple[0]).toEqual({ value: [1] })
    expect(array[0]).toEqual({ value: [2] })
    expect(Object.isFrozen(tuple[0])).toBe(true)
    expect(Object.isFrozen(tuple[0].value)).toBe(true)
    expect(Object.isFrozen(array[0])).toBe(true)
    expect(Object.isFrozen(array[0]?.value)).toBe(true)
  })
})

describe("structural value rejection", () => {
  it("rejects unsupported types with their structural path", () => {
    expect(() => Data.struct({ profile: { compute: (() => 1) as never } })).toThrow(
      contractError("UnsupportedType", ["profile", "compute"]),
    )
  })

  it("rejects unsupported prototypes with their structural path", () => {
    expect(() => Data.array([{ items: new Set() as never }])).toThrow(
      contractError("UnsupportedPrototype", [0, "items"]),
    )
  })

  it("rejects accessors and symbol-keyed properties", () => {
    const accessor = Object.defineProperty({}, "secret", {
      enumerable: true,
      get: () => "value",
    })
    const symbol = Symbol("secret")
    const symbolKeyed = { [symbol]: "value" }

    expect(() => Data.struct(accessor)).toThrow(contractError("UnsupportedProperty", ["secret"]))
    expect(() => Data.struct(symbolKeyed)).toThrow(contractError("UnsupportedProperty", [symbol]))
  })

  it("rejects cycles at the repeated path", () => {
    const cyclic: { self?: unknown } = {}
    cyclic.self = cyclic

    expect(() => Data.struct(cyclic as never)).toThrow(contractError("CyclicValue", ["self"]))
  })

  it("rejects invalid root container shapes with DataContractError", () => {
    const Tagged = Data.tagged("Tagged")<{ value: string }>()

    expect(() => Data.struct([] as never)).toThrow(contractError("UnsupportedPrototype", []))
    expect(() => Data.array({} as never)).toThrow(contractError("UnsupportedPrototype", []))
    expect(() => Tagged(null as never)).toThrow(contractError("UnsupportedType", []))
  })
})

describe("structural equality and hashing laws", () => {
  const makeLawValues = (): ReadonlyArray<Comparable> => [
    Data.struct<Record<string, Data.StructuralValue>>({}),
    Data.struct<Record<string, Data.StructuralValue>>({ value: undefined }),
    Data.struct({ value: NaN, nested: { count: 1n } }),
    Data.tuple("value", -0, { enabled: true }),
    Data.array([1, undefined, { label: "value" }]),
  ]

  it("is reflexive", () => {
    for (const value of makeLawValues()) {
      expect(value.equals(value as never)).toBe(true)
    }
  })

  it("is symmetric", () => {
    const pairs: ReadonlyArray<readonly [Comparable, Comparable]> = [
      [Data.struct({ value: 1 }), Data.struct({ value: 1 })],
      [Data.struct({ value: 1 }), Data.struct({ value: 2 })],
      [Data.tuple("a", 1), Data.tuple("a", 1)],
      [Data.array([1, 2]), Data.array([2, 1])],
    ]

    for (const [left, right] of pairs) {
      expect(left.equals(right as never)).toBe(right.equals(left as never))
    }
  })

  it("is transitive", () => {
    const triples: ReadonlyArray<readonly [Comparable, Comparable, Comparable]> = [
      [
        Data.struct({ nested: { value: 1 } }),
        Data.struct({ nested: { value: 1 } }),
        Data.struct({ nested: { value: 1 } }),
      ],
      [Data.tuple(NaN, 1n), Data.tuple(NaN, 1n), Data.tuple(NaN, 1n)],
      [Data.array(["a", { value: -0 }]), Data.array(["a", { value: -0 }]), Data.array(["a", { value: -0 }])],
    ]

    for (const [first, second, third] of triples) {
      expect(first.equals(second as never)).toBe(true)
      expect(second.equals(third as never)).toBe(true)
      expect(first.equals(third as never)).toBe(true)
    }
  })

  it("gives equal values equal hashes", () => {
    const equalPairs: ReadonlyArray<readonly [Comparable, Comparable]> = [
      [Data.struct({ a: 1, b: 2 }), Data.struct({ b: 2, a: 1 })],
      [Data.struct({ value: NaN }), Data.struct({ value: NaN })],
      [Data.tuple(1n, { value: "a" }), Data.tuple(1n, { value: "a" })],
      [Data.array([1, undefined]), Data.array([1, undefined])],
    ]

    for (const [left, right] of equalPairs) {
      expect(left.equals(right as never)).toBe(true)
      expect(left.hash()).toBe(right.hash())
    }
  })

  it("distinguishes different key sets and missing properties", () => {
    const left = Data.struct<Record<string, Data.StructuralValue>>({ a: undefined })
    const right = Data.struct<Record<string, Data.StructuralValue>>({ b: undefined })
    const missing = Data.struct<Record<string, Data.StructuralValue>>({})

    expect(left.equals(right)).toBe(false)
    expect(left.equals(missing)).toBe(false)
  })

  it("makes object insertion order irrelevant", () => {
    const left = Data.struct({ a: 1, b: 2 })
    const right = Data.struct({ b: 2, a: 1 })

    expect(left.equals(right)).toBe(true)
    expect(left.hash()).toBe(right.hash())
  })

  it("distinguishes sparse arrays from explicit undefined", () => {
    const sparse: undefined[] = []
    sparse.length = 1
    const dense = [undefined]
    const sparseValue = Data.array(sparse)
    const denseValue = Data.array(dense)

    expect(sparseValue.equals(denseValue)).toBe(false)
    expect(sparseValue.hash()).not.toBe(denseValue.hash())
  })

  it("uses Object.is semantics for numbers", () => {
    expect(Data.struct({ value: NaN }).equals(Data.struct({ value: NaN }))).toBe(true)
    expect(Data.struct({ value: 0 }).equals(Data.struct({ value: -0 }))).toBe(false)
    expect(Data.struct({ value: 0 }).hash()).not.toBe(Data.struct({ value: -0 }).hash())
  })

  it("compares repeated acyclic references structurally", () => {
    const leftShared = { value: 1 }
    const rightShared = { value: 1 }
    const left = Data.struct({ first: leftShared, second: leftShared })
    const right = Data.struct({ first: rightShared, second: rightShared })

    expect(left.equals(right)).toBe(true)
    expect(left.hash()).toBe(right.hash())
  })

  it("keeps tagged equality and hashing lawful", () => {
    const Value = Data.tagged("Value")<{ nested: { value: number } }>()
    const first = Value({ nested: { value: 1 } })
    const second = Value({ nested: { value: 1 } })
    const third = Value({ nested: { value: 1 } })

    expect(Value.equals(first, first)).toBe(true)
    expect(Value.equals(first, second)).toBe(Value.equals(second, first))
    expect(Value.equals(first, second)).toBe(true)
    expect(Value.equals(second, third)).toBe(true)
    expect(Value.equals(first, third)).toBe(true)
    expect(Value.hash(first)).toBe(Value.hash(second))
  })
})
