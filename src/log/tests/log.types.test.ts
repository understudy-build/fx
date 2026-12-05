import { expectTypeOf, it } from "vitest"

import type { Fx } from "../../fx/index.ts"
import { Log } from "../index.ts"

it("preserves Fx channels through inherited log scopes", () => {
  type Value = { readonly id: string }
  type DomainError = { readonly _tag: "DomainError" }
  type Requirement = { readonly token: string }

  expectTypeOf(Log.withFields({ source: "test" })).toMatchTypeOf<
    (program: Fx.Fx<Value, DomainError, Requirement>) => Fx.Fx<Value, DomainError, Requirement>
  >()
  expectTypeOf(Log.withTiming("test")).toMatchTypeOf<
    (program: Fx.Fx<Value, DomainError, Requirement>) => Fx.Fx<Value, DomainError, Requirement>
  >()
})

it("annotates fields without adding errors or service requirements", () => {
  expectTypeOf(Log.annotate).toEqualTypeOf<(fields: Log.Fields) => Fx.Fx<void>>()
})
