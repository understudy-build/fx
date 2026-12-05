import { expectTypeOf, it } from "vitest"

import type { Exit } from "../../exit/index.ts"
import { Fx } from "../index.ts"

declare const program: Fx.Fx<number, "boom">

it("keeps terminal result shapes explicit", () => {
  const _assertRunInference = () => {
    expectTypeOf(Fx.runSync(program)).toEqualTypeOf<Exit.Exit<number, "boom">>()
    expectTypeOf(Fx.runPromise(program)).toEqualTypeOf<Promise<Exit.Exit<number, "boom">>>()
  }
  void _assertRunInference
})

it("removes implicit execution and rejects async generators", () => {
  type RemovedExecutionKeys = Extract<"run" | "fn", keyof typeof Fx>
  expectTypeOf<RemovedExecutionKeys>().toEqualTypeOf<never>()

  const _assertAsyncGeneratorsAreRejected = () => {
    // @ts-expect-error Fx.gen only accepts ordinary generators.
    Fx.gen(async function* () {
      yield undefined as never
      return 1
    })
  }
  void _assertAsyncGeneratorsAreRejected
})

it("rejects effects yielded as values; only failures and tags may be yielded without delegation", () => {
  const _assertBareYield = () => {
    const inner: Fx.Fx<number> = Fx.gen(function* () {
      return yield* Fx.ok(1)
    })
    const bare = Fx.gen(function* () {
      const value = (yield inner) as number
      return value + 1
    })
    // A bare `yield fx` puts the Fx object in the error channel instead of running it.
    expectTypeOf<Fx.ErrorOf<typeof bare>>().toEqualTypeOf<Fx.Fx<number>>()

    const delegated = Fx.gen(function* () {
      return (yield* inner) + 1
    })
    expectTypeOf(Fx.runSync(delegated)).toEqualTypeOf<Exit.Exit<number, never>>()

    const failure = Fx.gen(function* () {
      yield Fx.err("boom" as const)
      return 1
    })
    expectTypeOf(Fx.runSync(failure)).toEqualTypeOf<Exit.Exit<number, "boom">>()
  }
  void _assertBareYield
})
