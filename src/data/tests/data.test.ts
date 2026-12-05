import { describe, it, expect } from "vitest"

import { Data } from "../index.ts"

// ============================================================================
// Data.tagged() tests
// ============================================================================

describe("tagged", () => {
  const Person = Data.tagged("Person")<{ name: string; age: number }>()

  it("creates tagged values with _tag", () => {
    const alice = Person({ name: "Alice", age: 30 })
    expect(alice._tag).toBe("Person")
    expect(alice.name).toBe("Alice")
    expect(alice.age).toBe(30)
  })

  it("equals() compares structurally", () => {
    const alice1 = Person({ name: "Alice", age: 30 })
    const alice2 = Person({ name: "Alice", age: 30 })
    const bob = Person({ name: "Bob", age: 25 })

    expect(Person.equals(alice1, alice2)).toBe(true)
    expect(Person.equals(alice1, bob)).toBe(false)
  })

  it("equals() returns true for same reference", () => {
    const alice = Person({ name: "Alice", age: 30 })
    expect(Person.equals(alice, alice)).toBe(true)
  })

  it("equals() performs deep comparison for nested objects", () => {
    const User = Data.tagged("User")<{ name: string; meta: { level: number } }>()
    const u1 = User({ name: "Alice", meta: { level: 5 } })
    const u2 = User({ name: "Alice", meta: { level: 5 } })
    const u3 = User({ name: "Alice", meta: { level: 10 } })

    expect(User.equals(u1, u2)).toBe(true)
    expect(User.equals(u1, u3)).toBe(false)
  })

  it("hash() produces consistent values", () => {
    const alice1 = Person({ name: "Alice", age: 30 })
    const alice2 = Person({ name: "Alice", age: 30 })
    const bob = Person({ name: "Bob", age: 25 })

    expect(Person.hash(alice1)).toBe(Person.hash(alice2))
    expect(Person.hash(alice1)).not.toBe(Person.hash(bob))
  })

  it("separates tag checks from trusted-union narrowing", () => {
    const alice = Person({ name: "Alice", age: 30 })
    const notPerson = { name: "Alice", age: 30 }
    const wrongType = { _tag: "Animal", name: "Alice", age: 30 }
    const incomplete = { _tag: "Person" }

    expect(Person.is(alice)).toBe(true)
    expect(Person.is(wrongType)).toBe(false)
    expect(Person.isTag(incomplete)).toBe(true)
    expect(Person.isTag(notPerson)).toBe(false)
    expect(Person.isTag(null)).toBe(false)
    expect(Person.isTag(undefined)).toBe(false)
    expect(Person.isTag("string")).toBe(false)
  })

  it("owns and deeply freezes payload values", () => {
    const input = { name: "Alice", age: 30, metadata: { roles: ["admin"] } }
    const User = Data.tagged("User")<typeof input>()
    const alice = User(input)
    input.metadata.roles.push("member")

    expect(Object.isFrozen(alice)).toBe(true)
    expect(Object.isFrozen(alice.metadata)).toBe(true)
    expect(Object.isFrozen(alice.metadata.roles)).toBe(true)
    expect(alice.metadata.roles).toEqual(["admin"])

    expect(() => {
      // @ts-expect-error - testing runtime immutability
      alice.name = "Bob"
    }).toThrow(TypeError)
  })

  it("rejects payload-owned discriminators and unsupported nested values", () => {
    expect(() => Person({ _tag: "Other", name: "Alice", age: 30 } as never)).toThrow(Data.ContractError)
    expect(() => Person({ name: "Alice", age: 30, value: new Date() } as never)).toThrow(Data.ContractError)
  })

  it("stores _tag on constructor", () => {
    expect(Person._tag).toBe("Person")
  })
})

// ============================================================================
// Data.struct() tests
// ============================================================================

describe("struct", () => {
  it("creates plain objects without _tag", () => {
    const point = Data.struct({ x: 10, y: 20 })
    expect(point.x).toBe(10)
    expect(point.y).toBe(20)
    expect("_tag" in point).toBe(false)
  })

  it("equals() compares structurally", () => {
    const point1 = Data.struct({ x: 10, y: 20 })
    const point2 = Data.struct({ x: 10, y: 20 })
    const point3 = Data.struct({ x: 10, y: 30 })

    expect(point1.equals(point2)).toBe(true)
    expect(point1.equals(point3)).toBe(false)
  })

  it("equals() performs deep comparison", () => {
    const s1 = Data.struct({ a: 1, nested: { b: 2 } })
    const s2 = Data.struct({ a: 1, nested: { b: 2 } })
    const s3 = Data.struct({ a: 1, nested: { b: 3 } })

    expect(s1.equals(s2)).toBe(true)
    expect(s1.equals(s3)).toBe(false)
  })

  it("hash() produces consistent values", () => {
    const point1 = Data.struct({ x: 10, y: 20 })
    const point2 = Data.struct({ x: 10, y: 20 })
    const point3 = Data.struct({ x: 10, y: 30 })

    expect(point1.hash()).toBe(point2.hash())
    expect(point1.hash()).not.toBe(point3.hash())
  })

  it("values are frozen", () => {
    const point = Data.struct({ x: 10, y: 20 })
    expect(Object.isFrozen(point)).toBe(true)

    expect(() => {
      // @ts-expect-error - testing runtime immutability
      point.x = 5
    }).toThrow(TypeError)
  })

  it("equals/hash are non-enumerable", () => {
    const point = Data.struct({ x: 10, y: 20 })
    const keys = Object.keys(point)

    expect(keys).toContain("x")
    expect(keys).toContain("y")
    expect(keys).not.toContain("equals")
    expect(keys).not.toContain("hash")
  })
})

// ============================================================================
// Data.tuple() tests
// ============================================================================

describe("tuple", () => {
  it("creates tuples with correct types", () => {
    const t = Data.tuple(1, "hello", true)
    expect(t[0]).toBe(1)
    expect(t[1]).toBe("hello")
    expect(t[2]).toBe(true)
    expect(t.length).toBe(3)
  })

  it("equals() compares structurally", () => {
    const t1 = Data.tuple(1, "hello", true)
    const t2 = Data.tuple(1, "hello", true)
    const t3 = Data.tuple(1, "hello", false)

    expect(t1.equals(t2)).toBe(true)
    expect(t1.equals(t3)).toBe(false)
  })

  it("equals() handles different lengths", () => {
    const t1 = Data.tuple(1, 2)
    const t2 = Data.tuple(1, 2, 3)

    expect(t1.equals(t2)).toBe(false)
  })

  it("equals() performs deep comparison", () => {
    const t1 = Data.tuple({ a: 1 }, [1, 2, 3])
    const t2 = Data.tuple({ a: 1 }, [1, 2, 3])
    const t3 = Data.tuple({ a: 1 }, [1, 2, 4])

    expect(t1.equals(t2)).toBe(true)
    expect(t1.equals(t3)).toBe(false)
  })

  it("hash() produces consistent values", () => {
    const t1 = Data.tuple(1, "hello", true)
    const t2 = Data.tuple(1, "hello", true)
    const t3 = Data.tuple(1, "hello", false)

    expect(t1.hash()).toBe(t2.hash())
    expect(t1.hash()).not.toBe(t3.hash())
  })

  it("values are frozen", () => {
    const t = Data.tuple(1, "hello", true)
    expect(Object.isFrozen(t)).toBe(true)

    expect(() => {
      // @ts-expect-error - testing runtime immutability
      t[0] = 5
    }).toThrow(TypeError)
  })

  it("equals/hash are non-enumerable", () => {
    const t = Data.tuple(1, 2, 3)
    const keys = Object.keys(t)

    expect(keys).toContain("0")
    expect(keys).toContain("1")
    expect(keys).toContain("2")
    expect(keys).not.toContain("equals")
    expect(keys).not.toContain("hash")
  })

  it("handles empty tuple", () => {
    const t1 = Data.tuple()
    const t2 = Data.tuple()

    expect(t1.equals(t2)).toBe(true)
    expect(t1.length).toBe(0)
  })
})

// ============================================================================
// Data.array() tests
// ============================================================================

describe("array", () => {
  it("creates arrays with correct types", () => {
    const arr = Data.array([1, 2, 3])

    expect(arr[0]).toBe(1)
    expect(arr[1]).toBe(2)
    expect(arr[2]).toBe(3)
    expect(arr.length).toBe(3)
  })

  it("equals() compares structurally", () => {
    const arr1 = Data.array([1, 2, 3])
    const arr2 = Data.array([1, 2, 3])
    const arr3 = Data.array([1, 2, 4])

    expect(arr1.equals(arr2)).toBe(true)
    expect(arr1.equals(arr3)).toBe(false)
  })

  it("equals() handles different lengths", () => {
    const arr1 = Data.array([1, 2])
    const arr2 = Data.array([1, 2, 3])

    expect(arr1.equals(arr2)).toBe(false)
  })

  it("equals() performs deep comparison", () => {
    const arr1 = Data.array([{ a: 1 }, { b: 2 }])
    const arr2 = Data.array([{ a: 1 }, { b: 2 }])
    const arr3 = Data.array([{ a: 1 }, { b: 3 }])

    expect(arr1.equals(arr2)).toBe(true)
    expect(arr1.equals(arr3)).toBe(false)
  })

  it("hash() produces consistent values", () => {
    const arr1 = Data.array([1, 2, 3])
    const arr2 = Data.array([1, 2, 3])
    const arr3 = Data.array([1, 2, 4])

    expect(arr1.hash()).toBe(arr2.hash())
    expect(arr1.hash()).not.toBe(arr3.hash())
  })

  it("map() returns ArrayValue", () => {
    const arr1 = Data.array([1, 2, 3])
    const mapped = arr1.map((x) => x * 2)

    expect(mapped[0]).toBe(2)
    expect(mapped[1]).toBe(4)
    expect(mapped[2]).toBe(6)
    expect(typeof mapped.equals).toBe("function")
    expect(typeof mapped.hash).toBe("function")
  })

  it("map() preserves ArrayValue chain", () => {
    const arr1 = Data.array([1, 2, 3])
    const arr2 = Data.array([2, 4, 6])

    expect(arr1.map((x) => x * 2).equals(arr2)).toBe(true)
  })

  it("filter() returns ArrayValue", () => {
    const arr = Data.array([1, 2, 3, 4, 5])
    const filtered = arr.filter((x) => x > 2)

    expect(filtered.length).toBe(3)
    expect(filtered[0]).toBe(3)
    expect(filtered[1]).toBe(4)
    expect(filtered[2]).toBe(5)
    expect(typeof filtered.equals).toBe("function")
    expect(typeof filtered.hash).toBe("function")
  })

  it("filter() preserves ArrayValue chain", () => {
    const arr1 = Data.array([1, 2, 3, 4, 5])
    const arr2 = Data.array([3, 4, 5])

    expect(arr1.filter((x) => x > 2).equals(arr2)).toBe(true)
  })

  it("values are frozen", () => {
    const arr = Data.array([1, 2, 3])
    expect(Object.isFrozen(arr)).toBe(true)

    expect(() => {
      // @ts-expect-error - testing runtime immutability
      arr[0] = 5
    }).toThrow(TypeError)

    expect(() => {
      // @ts-expect-error - testing runtime immutability
      arr.push(4)
    }).toThrow(TypeError)
  })

  it("equals/hash/map/filter are non-enumerable", () => {
    const arr = Data.array([1, 2, 3])
    const keys = Object.keys(arr)

    expect(keys).toContain("0")
    expect(keys).toContain("1")
    expect(keys).toContain("2")
    expect(keys).not.toContain("equals")
    expect(keys).not.toContain("hash")
    expect(keys).not.toContain("map")
    expect(keys).not.toContain("filter")
  })

  it("handles empty array", () => {
    const arr1 = Data.array<number>([])
    const arr2 = Data.array<number>([])

    expect(arr1.equals(arr2)).toBe(true)
    expect(arr1.length).toBe(0)
  })
})
