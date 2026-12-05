import { expectTypeOf, it } from "vitest"

import { pipe } from "../../functions/pipe.ts"
import type { Result } from "../../result/result.types.ts"
import { Option } from "../index.ts"
import type { Option as OptionType } from "../option.types.ts"

it("returns the union of handler return types from match", () => {
  const input = Option.some(1)

  expectTypeOf(Option.match(input, { Some: (n) => n, None: () => "none" as const })).toEqualTypeOf<number | "none">()
  expectTypeOf(pipe(input, Option.match({ Some: (n: number) => n, None: () => null }))).toEqualTypeOf<number | null>()
})

it("narrows the value type when filter takes a type guard", () => {
  const input = Option.some("a") as OptionType<string | number>
  const isString = (value: string | number): value is string => typeof value === "string"

  expectTypeOf(Option.filter(input, isString)).toEqualTypeOf<OptionType<string>>()
  expectTypeOf(pipe(input, Option.filter(isString))).toEqualTypeOf<OptionType<string>>()
})

it("widens the unwrapOr result with the fallback type", () => {
  const input = Option.some(1)

  expectTypeOf(Option.unwrapOr(input, undefined)).toEqualTypeOf<number | undefined>()
  expectTypeOf(pipe(input, Option.unwrapOr(null))).toEqualTypeOf<number | null>()
  expectTypeOf(Option.unwrapOrElse(input, () => "none" as const)).toEqualTypeOf<number | "none">()
})

it("converts to Result and undefined", () => {
  const input = Option.some(1)

  expectTypeOf(Option.toResult(input, { onNone: () => "missing" as const })).toEqualTypeOf<Result<number, "missing">>()
  expectTypeOf(Option.toUndefined(input)).toEqualTypeOf<number | undefined>()
})
