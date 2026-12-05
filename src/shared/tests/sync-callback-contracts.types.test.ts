import { expectTypeOf, it } from "vitest"

import { Option, Result } from "../../index.ts"

it("rejects Promise-returning tap callbacks", () => {
  const assertRejectedCallbacks = () => {
    // @ts-expect-error Option.tap does not sequence Promise callbacks.
    Option.tap(Option.some(1), async () => undefined)
    // @ts-expect-error Result.tap does not sequence Promise callbacks.
    Result.tap(async (_value: number) => undefined)(Result.ok(1))
    // @ts-expect-error Result.tapErr does not sequence Promise callbacks.
    Result.tapErr(async (_error: string) => undefined)(Result.err("boom"))
  }

  expectTypeOf(assertRejectedCallbacks).toBeFunction()
})
