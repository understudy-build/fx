import { runInNewContext } from "node:vm"

import { describe, it, expect } from "vitest"

import { isPromise } from "../is-promise.ts"

describe("isPromise", () => {
  describe("returns true for promises", () => {
    it("should return true for Promise.resolve()", () => {
      expect(isPromise(Promise.resolve())).toBe(true)
    })

    it("should return true for Promise.resolve with value", () => {
      expect(isPromise(Promise.resolve(42))).toBe(true)
    })

    it("should return true for Promise.reject()", () => {
      const rejected = Promise.reject(new Error("test"))
      rejected.catch(() => {}) // prevent unhandled rejection
      expect(isPromise(rejected)).toBe(true)
    })

    it("should return true for new Promise()", () => {
      expect(isPromise(new Promise(() => {}))).toBe(true)
    })

    it("should return true for async function result", () => {
      const asyncFn = async () => 42
      expect(isPromise(asyncFn())).toBe(true)
    })

    it("should return true for thenable objects", () => {
      const thenable = {
        // oxlint-disable-next-line no-thenable -- This is a test
        then: (resolve: (value: number) => void) => resolve(42),
      }
      expect(isPromise(thenable)).toBe(true)
    })

    it("should return true for cross-realm promises", () => {
      const crossRealmPromise = runInNewContext("Promise.resolve(42)")
      expect(isPromise(crossRealmPromise)).toBe(true)
    })
  })

  describe("returns false for non-promises", () => {
    it("should return false for null", () => {
      expect(isPromise(null)).toBe(false)
    })

    it("should return false for undefined", () => {
      expect(isPromise(undefined)).toBe(false)
    })

    it("should return false for numbers", () => {
      expect(isPromise(42)).toBe(false)
      expect(isPromise(0)).toBe(false)
      expect(isPromise(NaN)).toBe(false)
    })

    it("should return false for strings", () => {
      expect(isPromise("")).toBe(false)
      expect(isPromise("hello")).toBe(false)
    })

    it("should return false for booleans", () => {
      expect(isPromise(true)).toBe(false)
      expect(isPromise(false)).toBe(false)
    })

    it("should return false for plain objects", () => {
      expect(isPromise({})).toBe(false)
      // oxlint-disable-next-line no-thenable -- This is a test
      expect(isPromise({ then: "not a function" })).toBe(false)
    })

    it("should return false for arrays", () => {
      expect(isPromise([])).toBe(false)
      expect(isPromise([1, 2, 3])).toBe(false)
    })

    it("should return false for functions", () => {
      expect(isPromise(() => {})).toBe(false)
      expect(isPromise(async () => {})).toBe(false) // the function itself, not its result
    })

    it("should return false for Date objects", () => {
      expect(isPromise(new Date())).toBe(false)
    })

    it("should return false for RegExp objects", () => {
      expect(isPromise(/test/)).toBe(false)
    })

    it("should return false for Map objects", () => {
      expect(isPromise(new Map())).toBe(false)
    })

    it("should return false for Set objects", () => {
      expect(isPromise(new Set())).toBe(false)
    })

    it("should return false for symbols", () => {
      expect(isPromise(Symbol("test"))).toBe(false)
    })

    it("should return false for BigInt", () => {
      expect(isPromise(BigInt(42))).toBe(false)
    })
  })
})
