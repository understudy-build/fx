import { expectTypeOf, it } from "vitest"

import { pipe } from "../../functions/pipe.ts"
import { Result } from "../index.ts"
import type { Result as ResultType } from "../result.types.ts"

it("preserves distinct handler return types in data-first match", () => {
  const result = Result.ok(1) as ResultType<number, string>
  const matched = Result.match(result, {
    Ok: (value) => value,
    Err: async () => {
      await Promise.resolve()
      return undefined
    },
  })

  expectTypeOf(matched).toEqualTypeOf<number | Promise<undefined>>()
})

it("preserves distinct handler return types in data-last match", () => {
  const result = Result.ok(1) as ResultType<number, string>
  const matched = Result.match({
    Ok: (value: number) => value,
    Err: async (_error: string) => {
      await Promise.resolve()
      return undefined
    },
  })(result)

  expectTypeOf(matched).toEqualTypeOf<number | Promise<undefined>>()
})

it("narrows the success type when filter takes a type guard", () => {
  const input = Result.ok("a") as ResultType<string | number, "bad">
  const isString = (value: string | number): value is string => typeof value === "string"

  expectTypeOf(Result.filter(input, isString, () => "not a string" as const)).toEqualTypeOf<
    ResultType<string, "bad" | "not a string">
  >()
  expectTypeOf(
    pipe(
      input,
      Result.filter(isString, () => "not a string" as const),
    ),
  ).toEqualTypeOf<ResultType<string, "bad" | "not a string">>()
})

it("widens the unwrapOr result with the fallback type", () => {
  const input = Result.ok(1) as ResultType<number, string>

  expectTypeOf(Result.unwrapOr(input, undefined)).toEqualTypeOf<number | undefined>()
  expectTypeOf(pipe(input, Result.unwrapOr(null))).toEqualTypeOf<number | null>()
  expectTypeOf(Result.unwrapOrElse(input, () => "none" as const)).toEqualTypeOf<number | "none">()
})

it("keeps the non-nullable type from fromNullable", () => {
  const port = undefined as string | undefined

  expectTypeOf(Result.fromNullable(port, { onNull: () => "missing" as const })).toEqualTypeOf<
    ResultType<string, "missing">
  >()
})

it("types the callback form's error as ThrownError and keeps the catch form's error", () => {
  const parsed = Result.fromTry(() => JSON.parse("{}") as unknown)
  const mapped = Result.fromTry({ try: () => 1, catch: () => "invalid" as const })

  expectTypeOf(parsed).toEqualTypeOf<ResultType<unknown, Result.ThrownError>>()
  expectTypeOf(mapped).toEqualTypeOf<ResultType<number, "invalid">>()
  expectTypeOf<Result.ThrownError["cause"]>().toBeUnknown()
  expectTypeOf<Result.ThrownError["_tag"]>().toEqualTypeOf<"ThrownError">()
})
