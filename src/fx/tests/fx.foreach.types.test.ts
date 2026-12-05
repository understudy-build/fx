import { expectTypeOf, it } from "vitest"

import { pipe } from "../../functions/pipe.ts"
import { Result } from "../../result/index.ts"
import { Service } from "../../service/index.ts"
import { Fx } from "../index.ts"

it("infers Fx.forEachDiscard as Fx.Fx<void>", () => {
  const fx = Fx.forEachDiscard([1, 2, 3], (n) => Fx.sync(() => n))

  expectTypeOf(fx).toEqualTypeOf<Fx.Fx<void>>()
})

it("infers Fx.forEach output as Fx.Fx<Array<B>>", () => {
  const fx = Fx.forEach([1, 2, 3], (n) => Fx.sync(() => `${n}`))

  expectTypeOf(fx).toEqualTypeOf<Fx.Fx<Array<string>>>()
})

it("infers E and R unions across mapped effects", () => {
  type AService = { readonly a: string }
  type BService = { readonly b: string }

  const A = Service.tag<AService>()("ForEachTypeA")
  const B = Service.tag<BService>()("ForEachTypeB")

  const mapped = (index: 0 | 1) =>
    index === 0
      ? Fx.gen(function* () {
          const service = yield* A
          return service.a.length
        })
      : Fx.gen(function* () {
          yield* B
          return yield* Result.err("boom" as const)
        })

  expectTypeOf(Fx.forEach([0, 1] as const, mapped)).toEqualTypeOf<
    Fx.Fx<Array<number>, "boom", "ForEachTypeA" | "ForEachTypeB">
  >()
  expectTypeOf(Fx.forEachDiscard([0, 1] as const, mapped)).toEqualTypeOf<
    Fx.Fx<void, "boom", "ForEachTypeA" | "ForEachTypeB">
  >()
})

it("supports data-last typing in pipe chains", () => {
  const fx = pipe(
    [1, 2, 3],
    Fx.forEach((n: number) => Fx.sync(() => n * 2), { concurrency: 2 }),
  )

  expectTypeOf(fx).toEqualTypeOf<Fx.Fx<Array<number>>>()
})

it("accepts a numeric or unbounded Concurrency", () => {
  expectTypeOf<Fx.Concurrency>().toEqualTypeOf<number | "unbounded">()
})
