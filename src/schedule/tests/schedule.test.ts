import { describe, expect, it } from "vitest"

import { Duration, Schedule } from "../../index.ts"

const thrown = (run: () => unknown): unknown => {
  try {
    run()
  } catch (error) {
    return error
  }
  throw new Error("expected a throw")
}

describe("Schedule", () => {
  it("counts retries after the first attempt and computes each delay", () => {
    const immediate = Schedule.retries(2)
    const fixed = Schedule.fixed({ retries: 3, delay: "1 second" })
    const backoff = Schedule.exponential({ retries: 4, baseDelay: 100, maxDelay: Duration.millis(300) })

    expect([immediate.retries, fixed.retries, backoff.retries]).toEqual([2, 3, 4])
    expect(immediate.delayForAttempt(1)).toBe(0)
    expect(fixed.delayForAttempt(3)).toBe(1_000)
    expect([1, 2, 3, 4].map(backoff.delayForAttempt)).toEqual([100, 200, 300, 300])
  })

  it("rejects a retry count that is not a non-negative integer", () => {
    expect(() => Schedule.retries(1.5)).toThrow(Schedule.InvalidRetryCountError)
    expect(() => Schedule.fixed({ retries: -1, delay: 10 })).toThrow(Schedule.InvalidRetryCountError)
  })

  it("rejects a non-positive factor", () => {
    expect(() => Schedule.exponential({ retries: 1, baseDelay: 10, factor: 0 })).toThrow(Schedule.InvalidFactorError)
  })

  it("names the delay field and keeps the Duration error as the cause", () => {
    const negative = thrown(() => Schedule.exponential({ retries: 1, baseDelay: 10, maxDelay: -1 }))
    expect(negative).toBeInstanceOf(Schedule.InvalidDelayError)
    expect(negative).toMatchObject({ field: "maxDelay", input: -1 })
    expect((negative as Schedule.InvalidDelayError).cause).toBeInstanceOf(Duration.InvalidError)

    const unparsable = thrown(() => Schedule.fixed({ retries: 1, delay: "5 mins" as Duration.Input }))
    expect(unparsable).toMatchObject({ field: "delay", input: "5 mins" })
    expect((unparsable as Schedule.InvalidDelayError).cause).toBeInstanceOf(Duration.ParseError)
  })
})
