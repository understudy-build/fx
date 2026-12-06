import { expectTypeOf, it } from "vitest"

import { Fx } from "../index.ts"

it("unions race values, errors, and requirements and rejects an empty list", () => {
  const a = Fx.ok(1 as const) as Fx.Fx<1, "a", "A">
  const b = Fx.ok("two" as const) as Fx.Fx<"two", "b", "B">

  expectTypeOf(Fx.race([a, b])).toEqualTypeOf<Fx.Fx<1 | "two", "a" | "b", "A" | "B">>()
  // @ts-expect-error -- a race requires at least one effect
  Fx.race([])
})

it("wraps firstSuccess errors in Fx.AllFailedError", () => {
  const a = Fx.ok(1 as const) as Fx.Fx<1, "a", "A">
  const b = Fx.ok(2 as const) as Fx.Fx<2, "b", "B">

  expectTypeOf(Fx.firstSuccess([a, b])).toEqualTypeOf<Fx.Fx<1 | 2, Fx.AllFailedError<"a" | "b">, "A" | "B">>()
})
