import { expectTypeOf, it } from "vitest"

import { pipe } from "../../functions/index.ts"
import { Fx } from "../../fx/index.ts"
import { Stream } from "../index.ts"

it("narrows element types with a type-guard filter", () => {
  const mixed = Stream.fromIterable<number | string>([1, "a", 2, "b"])
  const strings = Stream.filter(mixed, (value): value is string => typeof value === "string")

  expectTypeOf(strings).toEqualTypeOf<Stream.Stream<string>>()
})

it("unions error and requirement channels across mapFx, flatMap, and runCollect", () => {
  const source = Stream.of(1, 2) as Stream.Stream<number, "e1", "R1">
  const mapped = pipe(
    source,
    Stream.mapFx((n) => Fx.ok(String(n)) as Fx.Fx<string, "e2", "R2">, { concurrency: 2 }),
    Stream.flatMap((text) => Stream.of(text.length) as Stream.Stream<number, "e3", "R3">),
    Stream.runCollect,
  )

  expectTypeOf(mapped).toEqualTypeOf<Fx.Fx<Array<number>, "e1" | "e2" | "e3", "R1" | "R2" | "R3">>()
})
