import { expectTypeOf, it } from "vitest"

import { Data } from "../../data/index.ts"
import { Exit } from "../../exit/index.ts"
import { Fx } from "../index.ts"

it("preserves Fx.exit channels", () => {
  type DomainError = { readonly _tag: "DomainError" }
  type Requirement = { readonly token: string }

  const program = Fx.sync(() => 1) as unknown as Fx.Fx<number, DomainError, Requirement>

  expectTypeOf(Fx.exit(program)).toEqualTypeOf<Fx.Fx<Exit.Exit<number, DomainError>, never, Requirement>>()
  const captured = Exit.ok(1) as Exit.Exit<number, DomainError>
  expectTypeOf(Fx.fromExit(captured)).toEqualTypeOf<Fx.Fx<number, DomainError>>()
})

it("requires interrupted handlers and preserves each matcher payload", () => {
  const exit = Exit.ok(1) as Exit.Exit<number, string>

  Data.match(exit, {
    Ok: (variant) => expectTypeOf(variant).toEqualTypeOf<{ readonly _tag: "Ok"; readonly value: number }>(),
    Err: (variant) => expectTypeOf(variant).toEqualTypeOf<{ readonly _tag: "Err"; readonly error: string }>(),
    Defect: (variant) => expectTypeOf(variant).toEqualTypeOf<{ readonly _tag: "Defect"; readonly defect: unknown }>(),
    Interrupted: (variant) =>
      expectTypeOf(variant).toEqualTypeOf<{ readonly _tag: "Interrupted"; readonly fiberId: number }>(),
  })

  Exit.match(exit, {
    Ok: (value) => expectTypeOf(value).toEqualTypeOf<number>(),
    Err: (error) => expectTypeOf(error).toEqualTypeOf<string>(),
    Defect: (defect) => expectTypeOf(defect).toEqualTypeOf<unknown>(),
    Interrupted: (fiberId) => expectTypeOf(fiberId).toEqualTypeOf<number>(),
  })

  const _assertTypeErrors = () => {
    // @ts-expect-error Data.match must handle Interrupted exits exhaustively.
    Data.match(exit, {
      Ok: () => undefined,
      Err: () => undefined,
      Defect: () => undefined,
    })

    // @ts-expect-error Exit.match must handle Interrupted exits exhaustively.
    Exit.match(exit, {
      Ok: () => undefined,
      Err: () => undefined,
      Defect: () => undefined,
    })
  }
  void _assertTypeErrors
})
