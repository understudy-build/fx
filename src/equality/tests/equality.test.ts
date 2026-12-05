import { describe, expect, it } from "vitest"

import { Result } from "../../result/index.ts"
import { Schema } from "../../schema/index.ts"
import { deepEquals, deepHash } from "../equality.ts"

// ============================================================================
// Test Schemas
// ============================================================================

const Circle = Schema.tagged("Circle", { radius: Schema.number() })
const Rectangle = Schema.tagged("Rectangle", { width: Schema.number(), height: Schema.number() })
const Polygon = Schema.tagged("Polygon", { points: Schema.array(Schema.number()) })
const Nested = Schema.tagged("Nested", {
  name: Schema.string(),
  metadata: Schema.record(Schema.string(), Schema.union(Schema.string(), Schema.number())),
})

// ============================================================================
// Record.equals Tests
// ============================================================================

describe("Schema.tagged.equals", () => {
  it("should return true for equal values", () => {
    const c1 = Circle({ radius: 10 })
    const c2 = Circle({ radius: 10 })
    if (!Result.isOk(c1) || !Result.isOk(c2)) throw new Error("expected Ok")
    expect(Circle.equals(c1.value, c2.value)).toBe(true)
  })

  it("should return false for different values", () => {
    const c1 = Circle({ radius: 10 })
    const c2 = Circle({ radius: 20 })
    if (!Result.isOk(c1) || !Result.isOk(c2)) throw new Error("expected Ok")
    expect(Circle.equals(c1.value, c2.value)).toBe(false)
  })

  it("should return true for same reference", () => {
    const c1 = Circle({ radius: 10 })
    if (!Result.isOk(c1)) throw new Error("expected Ok")
    expect(Circle.equals(c1.value, c1.value)).toBe(true)
  })

  it("should handle nested objects", () => {
    const n1 = Nested({ name: "test", metadata: { key: "value", num: 42 } })
    const n2 = Nested({ name: "test", metadata: { key: "value", num: 42 } })
    const n3 = Nested({ name: "test", metadata: { key: "different", num: 42 } })
    if (!Result.isOk(n1) || !Result.isOk(n2) || !Result.isOk(n3)) throw new Error("expected Ok")
    expect(Nested.equals(n1.value, n2.value)).toBe(true)
    expect(Nested.equals(n1.value, n3.value)).toBe(false)
  })

  it("should handle arrays", () => {
    const p1 = Polygon({ points: [1, 2, 3] })
    const p2 = Polygon({ points: [1, 2, 3] })
    const p3 = Polygon({ points: [1, 2, 4] })
    const p4 = Polygon({ points: [1, 2] })
    if (!Result.isOk(p1) || !Result.isOk(p2) || !Result.isOk(p3) || !Result.isOk(p4)) throw new Error("expected Ok")
    expect(Polygon.equals(p1.value, p2.value)).toBe(true)
    expect(Polygon.equals(p1.value, p3.value)).toBe(false)
    expect(Polygon.equals(p1.value, p4.value)).toBe(false)
  })

  it("should handle records with multiple fields", () => {
    const r1 = Rectangle({ width: 10, height: 20 })
    const r2 = Rectangle({ width: 10, height: 20 })
    const r3 = Rectangle({ width: 10, height: 30 })
    if (!Result.isOk(r1) || !Result.isOk(r2) || !Result.isOk(r3)) throw new Error("expected Ok")
    expect(Rectangle.equals(r1.value, r2.value)).toBe(true)
    expect(Rectangle.equals(r1.value, r3.value)).toBe(false)
  })
})

// ============================================================================
// Record.hash Tests
// ============================================================================

describe("Schema.tagged.hash", () => {
  it("should return same hash for equal values", () => {
    const c1 = Circle({ radius: 10 })
    const c2 = Circle({ radius: 10 })
    if (!Result.isOk(c1) || !Result.isOk(c2)) throw new Error("expected Ok")
    expect(Circle.hash(c1.value)).toBe(Circle.hash(c2.value))
  })

  it("should return different hash for different values", () => {
    const c1 = Circle({ radius: 10 })
    const c2 = Circle({ radius: 20 })
    if (!Result.isOk(c1) || !Result.isOk(c2)) throw new Error("expected Ok")
    expect(Circle.hash(c1.value)).not.toBe(Circle.hash(c2.value))
  })

  it("should return a number", () => {
    const c = Circle({ radius: 10 })
    if (!Result.isOk(c)) throw new Error("expected Ok")
    expect(typeof Circle.hash(c.value)).toBe("number")
  })

  it("should return consistent hash for same value", () => {
    const c = Circle({ radius: 10 })
    if (!Result.isOk(c)) throw new Error("expected Ok")
    const hash1 = Circle.hash(c.value)
    const hash2 = Circle.hash(c.value)
    expect(hash1).toBe(hash2)
  })

  it("should handle nested objects", () => {
    const n1 = Nested({ name: "test", metadata: { key: "value" } })
    const n2 = Nested({ name: "test", metadata: { key: "value" } })
    if (!Result.isOk(n1) || !Result.isOk(n2)) throw new Error("expected Ok")
    expect(Nested.hash(n1.value)).toBe(Nested.hash(n2.value))
  })

  it("should handle arrays", () => {
    const p1 = Polygon({ points: [1, 2, 3] })
    const p2 = Polygon({ points: [1, 2, 3] })
    if (!Result.isOk(p1) || !Result.isOk(p2)) throw new Error("expected Ok")
    expect(Polygon.hash(p1.value)).toBe(Polygon.hash(p2.value))
  })
})

// ============================================================================
// ADT.equals Tests
// ============================================================================

// ============================================================================
// deepEquals Edge Cases
// ============================================================================

describe("deepEquals edge cases", () => {
  it("should handle null values", () => {
    expect(deepEquals(null, null)).toBe(true)
    expect(deepEquals(null, undefined)).toBe(false)
    expect(deepEquals(null, {})).toBe(false)
  })

  it("should handle undefined values", () => {
    expect(deepEquals(undefined, undefined)).toBe(true)
    expect(deepEquals(undefined, null)).toBe(false)
  })

  it("does not compare unsupported Date objects structurally", () => {
    const d1 = new Date("2024-01-01")
    const d2 = new Date("2024-01-01")
    expect(deepEquals(d1, d1)).toBe(true)
    expect(deepEquals(d1, d2)).toBe(false)
  })

  it("should handle empty objects", () => {
    expect(deepEquals({}, {})).toBe(true)
    expect(deepEquals({}, { a: 1 })).toBe(false)
  })

  it("should handle empty arrays", () => {
    expect(deepEquals([], [])).toBe(true)
    expect(deepEquals([], [1])).toBe(false)
  })

  it("should handle primitives", () => {
    expect(deepEquals(1, 1)).toBe(true)
    expect(deepEquals(1, 2)).toBe(false)
    expect(deepEquals("a", "a")).toBe(true)
    expect(deepEquals("a", "b")).toBe(false)
    expect(deepEquals(true, true)).toBe(true)
    expect(deepEquals(true, false)).toBe(false)
  })

  it("should handle different types", () => {
    expect(deepEquals(1, "1")).toBe(false)
    expect(deepEquals([], {})).toBe(false)
    expect(deepEquals(null, 0)).toBe(false)
  })

  it("should handle deeply nested objects", () => {
    const a = { level1: { level2: { level3: { value: 42 } } } }
    const b = { level1: { level2: { level3: { value: 42 } } } }
    const c = { level1: { level2: { level3: { value: 43 } } } }
    expect(deepEquals(a, b)).toBe(true)
    expect(deepEquals(a, c)).toBe(false)
  })

  it("should handle arrays with objects", () => {
    const a = [{ x: 1 }, { y: 2 }]
    const b = [{ x: 1 }, { y: 2 }]
    const c = [{ x: 1 }, { y: 3 }]
    expect(deepEquals(a, b)).toBe(true)
    expect(deepEquals(a, c)).toBe(false)
  })

  it("does not compare independently created cyclic objects structurally", () => {
    const a: Record<string, unknown> = { value: 1 }
    a["self"] = a

    const b: Record<string, unknown> = { value: 1 }
    b["self"] = b

    expect(deepEquals(a, a)).toBe(true)
    expect(deepEquals(a, b)).toBe(false)
  })

  it("should detect differences in cyclic objects", () => {
    const a: Record<string, unknown> = { value: 1 }
    a["self"] = a

    const b: Record<string, unknown> = { value: 2 }
    b["self"] = b

    expect(deepEquals(a, b)).toBe(false)
  })

  it("does not compare independently created cyclic arrays structurally", () => {
    const a: unknown[] = []
    a.push(a)

    const b: unknown[] = []
    b.push(b)

    expect(deepEquals(a, a)).toBe(true)
    expect(deepEquals(a, b)).toBe(false)
  })
})

// ============================================================================
// deepHash Edge Cases
// ============================================================================

describe("deepHash edge cases", () => {
  it("should handle null values", () => {
    const hash = deepHash(null)
    expect(typeof hash).toBe("number")
    expect(deepHash(null)).toBe(hash) // Consistent
  })

  it("should handle undefined values", () => {
    const hash = deepHash(undefined)
    expect(typeof hash).toBe("number")
    expect(deepHash(undefined)).toBe(hash) // Consistent
    expect(deepHash(undefined)).not.toBe(deepHash(null)) // Different from null
  })

  it("should handle NaN", () => {
    const hash = deepHash(NaN)
    expect(typeof hash).toBe("number")
    expect(deepHash(NaN)).toBe(hash) // Consistent
  })

  it("should handle Infinity", () => {
    const posInf = deepHash(Infinity)
    const negInf = deepHash(-Infinity)
    expect(typeof posInf).toBe("number")
    expect(typeof negInf).toBe("number")
    expect(posInf).not.toBe(negInf) // Different
  })

  it("hashes unsupported Date objects without structural guarantees", () => {
    const d1 = new Date("2024-01-01")
    expect(deepHash(d1)).toBe(deepHash(d1))
  })

  it("should be order-independent for object keys", () => {
    const a = { x: 1, y: 2, z: 3 }
    const b = { z: 3, x: 1, y: 2 }
    expect(deepHash(a)).toBe(deepHash(b))
  })

  it("should handle empty objects", () => {
    expect(deepHash({})).toBe(deepHash({}))
  })

  it("should handle empty arrays", () => {
    expect(deepHash([])).toBe(deepHash([]))
  })

  it("should produce different hashes for different types", () => {
    expect(deepHash(1)).not.toBe(deepHash("1"))
    expect(deepHash(true)).not.toBe(deepHash(1))
    expect(deepHash([])).not.toBe(deepHash({}))
  })

  it("should handle strings with varying lengths", () => {
    const short = deepHash("a")
    const long = deepHash("aaaaaaaaaa")
    expect(short).not.toBe(long)
  })

  it("should handle arrays with same elements in different order", () => {
    // Arrays are order-dependent
    const a = deepHash([1, 2, 3])
    const b = deepHash([3, 2, 1])
    expect(a).not.toBe(b)
  })

  it("should hash self-referential objects consistently", () => {
    const a: Record<string, unknown> = { value: 1 }
    a["self"] = a

    const b: Record<string, unknown> = { value: 1 }
    b["self"] = b

    expect(() => deepHash(a)).not.toThrow()
    expect(deepHash(a)).toBe(deepHash(b))
  })

  it("should produce different hashes for different cyclic objects", () => {
    const a: Record<string, unknown> = { value: 1 }
    a["self"] = a

    const b: Record<string, unknown> = { value: 2 }
    b["self"] = b

    expect(deepHash(a)).not.toBe(deepHash(b))
  })

  it("should hash cyclic arrays", () => {
    const a: unknown[] = []
    a.push(a)

    const b: unknown[] = []
    b.push(b)

    expect(() => deepHash(a)).not.toThrow()
    expect(deepHash(a)).toBe(deepHash(b))
  })
})

// ============================================================================
// Hash Contract Tests
// ============================================================================

describe("Hash contract: equals implies same hash", () => {
  it("should satisfy: equals(a, b) => hash(a) === hash(b) for records", () => {
    const c1 = Circle({ radius: 10 })
    const c2 = Circle({ radius: 10 })
    if (!Result.isOk(c1) || !Result.isOk(c2)) throw new Error("expected Ok")
    expect(Circle.equals(c1.value, c2.value)).toBe(true)
    expect(Circle.hash(c1.value)).toBe(Circle.hash(c2.value))
  })

  it("should satisfy contract for nested structures", () => {
    const n1 = Nested({ name: "test", metadata: { a: 1, b: 2 } })
    const n2 = Nested({ name: "test", metadata: { b: 2, a: 1 } }) // Different key order
    if (!Result.isOk(n1) || !Result.isOk(n2)) throw new Error("expected Ok")
    expect(Nested.equals(n1.value, n2.value)).toBe(true)
    expect(Nested.hash(n1.value)).toBe(Nested.hash(n2.value))
  })
})
