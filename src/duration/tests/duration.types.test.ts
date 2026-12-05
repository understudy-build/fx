import { expectTypeOf, describe, it } from "vitest"

import type { Result } from "../../result/index.ts"
import { Duration } from "../index.ts"

describe("Duration type inference", () => {
  it("keeps durations distinct from raw numbers", () => {
    const duration = Duration.seconds(1)
    expectTypeOf(duration).toEqualTypeOf<Duration.Duration>()

    const raw = 1_000
    // @ts-expect-error raw numbers are not durations
    const invalid: Duration.Duration = raw

    void invalid
  })

  it("accepts the intended input shapes", () => {
    const durationInput: Duration.Input = Duration.seconds(1)
    const numberInput: Duration.Input = 1_000
    const stringInput: Duration.Input = "5 minutes"

    expectTypeOf(durationInput).toBeNumber()
    expectTypeOf(numberInput).toBeNumber()
    expectTypeOf(stringInput).toBeString()
  })

  it("rejects unsupported compact string forms where possible", () => {
    expectTypeOf<"5m">().not.toExtend<Duration.Input>()
    // @ts-expect-error unsupported compact form
    const invalid: Duration.Input = "5m"
    void invalid
  })
})

describe("Duration decoding types", () => {
  it("keeps both failure channels in the Result", () => {
    expectTypeOf(Duration.parse("1 second")).toEqualTypeOf<Result.Result<Duration.Duration, Duration.ParseError>>()
    expectTypeOf(Duration.from(JSON.parse("1000"))).toEqualTypeOf<
      Result.Result<Duration.Duration, Duration.ParseError | Duration.InvalidError>
    >()
  })
})
