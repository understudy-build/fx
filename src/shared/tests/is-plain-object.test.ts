import { describe, it, expect } from "vitest"

import { isPlainObject } from "../is-plain-object.ts"

describe("isPlainObject", () => {
  describe("returns true for plain objects", () => {
    it("should return true for empty object literal", () => {
      expect(isPlainObject({})).toBe(true)
    })

    it("should return true for object literal with properties", () => {
      expect(isPlainObject({ a: 1, b: 2 })).toBe(true)
    })

    it("should return true for nested object literals", () => {
      expect(isPlainObject({ a: { b: { c: 1 } } })).toBe(true)
    })

    it("should return true for Object.create(null)", () => {
      expect(isPlainObject(Object.create(null))).toBe(true)
    })

    it("should return true for Object.create(Object.prototype)", () => {
      expect(isPlainObject(Object.create(Object.prototype))).toBe(true)
    })

    it("should return true for new Object()", () => {
      // oxlint-disable-next-line eslint/no-object-constructor
      expect(isPlainObject(new Object())).toBe(true)
    })

    it("should return true for objects with symbol keys", () => {
      const sym = Symbol("test")
      expect(isPlainObject({ [sym]: "value" })).toBe(true)
    })
  })

  describe("returns false for non-plain objects", () => {
    it("should return false for null", () => {
      expect(isPlainObject(null)).toBe(false)
    })

    it("should return false for undefined", () => {
      expect(isPlainObject(undefined)).toBe(false)
    })

    it("should return false for numbers", () => {
      expect(isPlainObject(42)).toBe(false)
      expect(isPlainObject(0)).toBe(false)
      expect(isPlainObject(NaN)).toBe(false)
      expect(isPlainObject(Infinity)).toBe(false)
    })

    it("should return false for strings", () => {
      expect(isPlainObject("")).toBe(false)
      expect(isPlainObject("hello")).toBe(false)
    })

    it("should return false for booleans", () => {
      expect(isPlainObject(true)).toBe(false)
      expect(isPlainObject(false)).toBe(false)
    })

    it("should return false for arrays", () => {
      expect(isPlainObject([])).toBe(false)
      expect(isPlainObject([1, 2, 3])).toBe(false)
    })

    it("should return false for functions", () => {
      expect(isPlainObject(() => {})).toBe(false)
      expect(isPlainObject(function () {})).toBe(false)
      expect(isPlainObject(async () => {})).toBe(false)
    })

    it("should return false for class instances", () => {
      class MyClass {
        value = 42
      }
      expect(isPlainObject(new MyClass())).toBe(false)
    })

    it("should return false for Date objects", () => {
      expect(isPlainObject(new Date())).toBe(false)
    })

    it("should return false for RegExp objects", () => {
      expect(isPlainObject(/test/)).toBe(false)
      expect(isPlainObject(new RegExp("test"))).toBe(false)
    })

    it("should return false for Map objects", () => {
      expect(isPlainObject(new Map())).toBe(false)
    })

    it("should return false for Set objects", () => {
      expect(isPlainObject(new Set())).toBe(false)
    })

    it("should return false for WeakMap objects", () => {
      expect(isPlainObject(new WeakMap())).toBe(false)
    })

    it("should return false for WeakSet objects", () => {
      expect(isPlainObject(new WeakSet())).toBe(false)
    })

    it("should return false for Promise objects", () => {
      expect(isPlainObject(Promise.resolve())).toBe(false)
    })

    it("should return false for Error objects", () => {
      expect(isPlainObject(new Error("test"))).toBe(false)
    })

    it("should return false for symbols", () => {
      expect(isPlainObject(Symbol("test"))).toBe(false)
    })

    it("should return false for BigInt", () => {
      expect(isPlainObject(BigInt(42))).toBe(false)
    })

    it("should return false for ArrayBuffer", () => {
      expect(isPlainObject(new ArrayBuffer(8))).toBe(false)
    })

    it("should return false for typed arrays", () => {
      expect(isPlainObject(new Uint8Array(8))).toBe(false)
      expect(isPlainObject(new Int32Array(8))).toBe(false)
    })
  })

  describe("edge cases", () => {
    it("should return false for objects with custom prototype", () => {
      const proto = { customMethod: () => {} }
      const obj = Object.create(proto)
      expect(isPlainObject(obj)).toBe(false)
    })

    it("should handle objects with __proto__ property", () => {
      const obj = { __proto__: null }
      expect(isPlainObject(obj)).toBe(true)
    })

    it("should handle frozen objects", () => {
      expect(isPlainObject(Object.freeze({ a: 1 }))).toBe(true)
    })

    it("should handle sealed objects", () => {
      expect(isPlainObject(Object.seal({ a: 1 }))).toBe(true)
    })

    it("should handle objects with non-enumerable properties", () => {
      const obj = {}
      Object.defineProperty(obj, "hidden", { value: 42, enumerable: false })
      expect(isPlainObject(obj)).toBe(true)
    })
  })
})
