import { describe, expect, it } from "vitest"

import { Duration } from "../../duration/index.ts"
import { Fx } from "../index.ts"

const delayed = <A, E>(ms: number, outcome: () => Fx.Fx<A, E>) =>
  Fx.gen(function* () {
    yield* Fx.sleep(Duration.millis(ms))
    return yield* outcome()
  })

describe("Fx.race", () => {
  it("settles with the first effect to finish, even a failure", async () => {
    const exit = await Fx.runPromise(
      Fx.race([delayed(40, () => Fx.ok("slow")), delayed(5, () => Fx.err("fast" as const))]),
    )

    expect(exit).toEqual({ _tag: "Err", error: "fast" })
  })

  it("interrupts losers before settling", async () => {
    let cancelled = false
    const slow = Fx.ensuring(Fx.sleep(Duration.millis(200)), () =>
      Fx.sync(() => {
        cancelled = true
      }),
    )

    const exit = await Fx.runPromise(Fx.race([slow, delayed(5, () => Fx.ok("winner"))]))

    expect(exit).toEqual({ _tag: "Ok", value: "winner" })
    expect(cancelled).toBe(true)
  })
})

describe("Fx.firstSuccess", () => {
  it("settles with the first success after earlier failures and interrupts the rest", async () => {
    let slowCancelled = false
    const slow = Fx.ensuring(Fx.sleep(Duration.millis(200)), () =>
      Fx.sync(() => {
        slowCancelled = true
      }),
    )

    const exit = await Fx.runPromise(
      Fx.firstSuccess([delayed(5, () => Fx.err("first-fail")), delayed(15, () => Fx.ok("wins")), slow]),
    )

    expect(exit).toEqual({ _tag: "Ok", value: "wins" })
    expect(slowCancelled).toBe(true)
  })

  it("fails with AllFailedError holding errors in input order", async () => {
    const exit = await Fx.runPromise(
      Fx.firstSuccess([delayed(25, () => Fx.err("a" as const)), delayed(5, () => Fx.err("b" as const))]),
    )

    expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "AllFailedError", errors: ["a", "b"] } })
    expect(exit._tag === "Err" && exit.error instanceof Fx.AllFailedError).toBe(true)
  })

  it("settles immediately on a defect", async () => {
    const boom = Fx.sync<string>(() => {
      throw new Error("kaboom")
    })
    const exit = await Fx.runPromise(Fx.firstSuccess([boom, delayed(50, () => Fx.ok("late"))]))

    expect(exit._tag).toBe("Defect")
  })
})
