import { expectTypeOf, it } from "vitest"

import type { Fiber } from "../../fiber/index.ts"
import type { Option } from "../../option/index.ts"
import type { Result } from "../../result/index.ts"
import { Service } from "../../service/index.ts"
import { Fx } from "../index.ts"

it("infers channels from protocol implementers and keeps Fx covariant", () => {
  const T = Service.tag<{ readonly x: 1 }>()("ChannelsToken")

  expectTypeOf<Fx.ValueOf<Result.Result<number, string>>>().toEqualTypeOf<number>()
  expectTypeOf<Fx.ErrorOf<Result.Result<number, string>>>().toEqualTypeOf<string>()
  expectTypeOf<Fx.ValueOf<Option.Option<number>>>().toEqualTypeOf<number>()
  expectTypeOf<Fx.ValueOf<typeof T>>().toEqualTypeOf<{ readonly x: 1 }>()
  expectTypeOf<Fx.RequirementsOf<typeof T>>().toEqualTypeOf<"ChannelsToken">()

  const _variance = (narrow: Fx.Fx<number>, wide: Fx.Fx<unknown, unknown, unknown>, failing: Fx.Fx<number, string>) => {
    const widened: Fx.Fx<unknown, unknown, unknown> = narrow
    // @ts-expect-error a wider Fx is not a narrower one
    const narrowed: Fx.Fx<number> = wide
    // @ts-expect-error the error channel does not shrink
    const infallible: Fx.Fx<number, never> = failing
    return [widened, narrowed, infallible]
  }
  void _variance
})

it("propagates service requirements through Fx.fork and Fx.forkDetached", () => {
  const Db = Service.tag<{ readonly query: () => string }>()("ForkDb")
  const child = Fx.gen(function* () {
    const db = yield* Db
    return db.query()
  })

  const forked = Fx.fork(child)
  const detached = Fx.forkDetached(child)

  expectTypeOf(forked).toEqualTypeOf<Fx.Fx<Fiber.Fiber<string, never>, never, "ForkDb">>()
  expectTypeOf(detached).toEqualTypeOf<Fx.Fx<Fiber.Fiber<string, never>, never, "ForkDb">>()

  const _rejectUnprovided = () => {
    // @ts-expect-error forked effect still requires ForkDb
    void Fx.runPromise(forked)
    // @ts-expect-error detached forked effect still requires ForkDb
    void Fx.runPromise(detached)
  }
  void _rejectUnprovided
})
