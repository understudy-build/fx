import { describe, expect, it } from "vitest"

import { Result } from "../../result/index.ts"
import { Duration } from "../index.ts"

const ok = (result: Result.Result<Duration.Duration, unknown>) => {
  if (Result.isErr(result)) throw new Error("expected Ok", { cause: result.error })
  return result.value
}

const err = <E>(result: Result.Result<Duration.Duration, E>): E => {
  if (Result.isOk(result)) throw new Error(`expected Err, received ${String(result.value)}`)
  return result.error
}

describe("Duration", () => {
  describe("constructors", () => {
    it("creates millisecond-backed durations", () => {
      expect(Duration.millis(100)).toBe(100)
      expect(Duration.seconds(2)).toBe(2_000)
      expect(Duration.minutes(2)).toBe(120_000)
      expect(Duration.hours(1.5)).toBe(5_400_000)
      expect(Duration.days(1)).toBe(86_400_000)
      expect(Duration.weeks(1)).toBe(604_800_000)
      expect(Duration.toMillis(Duration.minutes(2))).toBe(120_000)
    })

    it.each([
      ["negative", () => Duration.seconds(-2)],
      ["NaN", () => Duration.millis(Number.NaN)],
      ["infinite", () => Duration.hours(Infinity)],
      ["overflowing", () => Duration.weeks(Number.MAX_VALUE)],
    ])("throws Duration.InvalidError for a %s value", (_label, make) => {
      expect(make).toThrow(Duration.InvalidError)
    })
  })

  describe("parse", () => {
    it("parses a number and a unit, ignoring case and surrounding space", () => {
      expect(ok(Duration.parse("250 millis"))).toBe(250)
      expect(ok(Duration.parse("1 second"))).toBe(1_000)
      expect(ok(Duration.parse("1.5 hours"))).toBe(5_400_000)
      expect(ok(Duration.parse(" 3 weeks "))).toBe(1_814_400_000)
      expect(ok(Duration.parse("1 HOURS"))).toBe(3_600_000)
    })

    it.each(["250ms", "1 hour 30 minutes", "1 month", "Infinity seconds", "-5 seconds", "1e3 seconds"])(
      "returns Duration.ParseError for %j",
      (input) => {
        const error = err(Duration.parse(input))
        expect(error).toBeInstanceOf(Duration.ParseError)
        expect(error).toMatchObject({ _tag: "DurationParseError", input })
        expect(error.message).toContain("Invalid duration string")
      },
    )
  })

  describe("from", () => {
    it("decodes durations, milliseconds, and strings", () => {
      expect(ok(Duration.from(Duration.seconds(5)))).toBe(5_000)
      expect(ok(Duration.from(5_000))).toBe(5_000)
      expect(ok(Duration.from("5 minutes"))).toBe(300_000)
    })

    it("returns Duration.InvalidError for an invalid number or an unsupported shape", () => {
      expect(err(Duration.from(-1))).toMatchObject({ _tag: "DurationInvalidError", input: -1 })
      expect(err(Duration.from({ seconds: 5 }))).toBeInstanceOf(Duration.InvalidError)
    })

    it("returns Duration.ParseError for an invalid string", () => {
      expect(err(Duration.from("soon"))).toBeInstanceOf(Duration.ParseError)
    })
  })
})
