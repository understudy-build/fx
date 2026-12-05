import { expectTypeOf, it } from "vitest"

import { Exit } from "../index.ts"

it("returns the union of handler return types from match", () => {
  const exit = Exit.ok(1) as Exit.Exit<number, "boom">

  const matched = Exit.match(exit, {
    Ok: (value) => value,
    Err: (error) => error,
    Defect: () => null,
    Interrupted: () => undefined,
  })

  expectTypeOf(matched).toEqualTypeOf<number | "boom" | null | undefined>()
})

it("narrows guards to the exported variant types", () => {
  const exit = Exit.ok(1) as Exit.Exit<number, "boom">

  expectTypeOf(Exit.isOk(exit) ? exit : undefined).toEqualTypeOf<Exit.Ok<number> | undefined>()
  expectTypeOf(Exit.isErr(exit) ? exit : undefined).toEqualTypeOf<Exit.Err<"boom"> | undefined>()
  expectTypeOf(Exit.isDefect(exit) ? exit : undefined).toEqualTypeOf<Exit.Defect | undefined>()
  expectTypeOf(Exit.isInterrupted(exit) ? exit : undefined).toEqualTypeOf<Exit.Interrupted | undefined>()
})
