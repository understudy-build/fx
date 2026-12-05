import { describe, expect, expectTypeOf, it, vi } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fx } from "../index.ts"

describe("Fx.sync", () => {
  it("runs the function on each run, not when built", () => {
    const now = vi.fn<() => number>(() => 1)
    const program = Fx.sync(now)

    expect(now).not.toHaveBeenCalled()
    expect(Fx.runSync(program)).toEqual(Exit.ok(1))
    expect(Fx.runSync(program)).toEqual(Exit.ok(1))
    expect(now).toHaveBeenCalledTimes(2)
  })

  it("turns a throw into a defect", () => {
    const boom = new Error("boom")

    expect(
      Fx.runSync(
        Fx.sync(() => {
          throw boom
        }),
      ),
    ).toEqual(Exit.defect(boom))
  })
})

describe("Fx.try", () => {
  it("runs the function on each run, not when built", () => {
    const parse = vi.fn<() => number>(() => 42)
    const program = Fx.try({ try: parse, catch: () => "invalid" as const })

    expect(parse).not.toHaveBeenCalled()
    expect(Fx.runSync(program)).toEqual(Exit.ok(42))
    expect(parse).toHaveBeenCalledOnce()
  })

  it("maps a throw to the typed error returned by catch", () => {
    const program = Fx.try({
      try: (): unknown => JSON.parse("{"),
      catch: (cause) => ({ _tag: "InvalidJson", syntax: cause instanceof SyntaxError }) as const,
    })

    expectTypeOf(program).toEqualTypeOf<Fx.Fx<unknown, { readonly _tag: "InvalidJson"; readonly syntax: boolean }>>()
    expect(Fx.runSync(program)).toEqual(Exit.err({ _tag: "InvalidJson", syntax: true }))
  })

  it("stops the enclosing workflow on a mapped throw", () => {
    const after = vi.fn<() => void>()
    const program = Fx.gen(function* () {
      yield* Fx.try({
        try: () => {
          throw new Error("boom")
        },
        catch: () => "failed" as const,
      })
      after()
    })

    expect(Fx.runSync(program)).toEqual(Exit.err("failed"))
    expect(after).not.toHaveBeenCalled()
  })
})

describe("Fx.void", () => {
  it("succeeds with undefined", () => {
    expectTypeOf(Fx.void).toEqualTypeOf<Fx.Fx<void>>()
    expect(Fx.runSync(Fx.void)).toEqual(Exit.ok(undefined))
  })
})
