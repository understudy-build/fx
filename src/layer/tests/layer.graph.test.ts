import { describe, expect, it } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fx } from "../../fx/index.ts"
import { Provide } from "../../provide/index.ts"
import { Service } from "../../service/index.ts"
import { Layer } from "../index.ts"

describe("Layer graph composition", () => {
  it("builds one shared provider once across a diamond", () => {
    const Database = Service.tag<{ readonly instance: number }>()("Database")
    const Left = Service.tag<{ readonly database: { readonly instance: number } }>()("Left")
    const Right = Service.tag<{ readonly database: { readonly instance: number } }>()("Right")
    let builds = 0

    const DatabaseLive = Layer.fx(
      Database,
      Fx.gen(function* () {
        builds += 1
        return yield* Fx.ok({ instance: builds })
      }),
    )
    const LeftLive = Layer.fx(
      Left,
      Fx.gen(function* () {
        return { database: yield* Database }
      }),
    )
    const RightLive = Layer.fx(
      Right,
      Fx.gen(function* () {
        return { database: yield* Database }
      }),
    )
    const graph = Layer.merge(LeftLive, RightLive, DatabaseLive)
    const program = Fx.gen(function* () {
      return [(yield* Left).database, (yield* Right).database] as const
    })

    const exit = Fx.runSync(Provide.layers(graph)(program))

    if (exit._tag !== "Ok") throw new Error(`expected Ok, got ${exit._tag}`)
    expect(exit.value[0]).toBe(exit.value[1])
    expect(builds).toBe(1)
  })

  it("reuses one suspended provider across dependent consumers", async () => {
    const Database = Service.tag<{ readonly instance: number }>()("AsyncDatabase")
    const Left = Service.tag<{ readonly instance: number }>()("AsyncLeft")
    const Right = Service.tag<{ readonly instance: number }>()("AsyncRight")
    let builds = 0

    const DatabaseLive = Layer.fx(
      Database,
      Fx.gen(function* () {
        builds += 1
        yield* Fx.yieldNow()
        return { instance: builds }
      }),
    )
    const LeftLive = Layer.fx(
      Left,
      Fx.gen(function* () {
        const database = yield* Database
        return { instance: database.instance }
      }),
    )
    const RightLive = Layer.fx(
      Right,
      Fx.gen(function* () {
        const database = yield* Database
        return { instance: database.instance }
      }),
    )
    const graph = Layer.merge(RightLive, DatabaseLive, LeftLive)
    const program = Fx.gen(function* () {
      return [(yield* Left).instance, (yield* Right).instance] as const
    })

    const exit = await Fx.runPromise(Provide.layers(graph)(program))

    expect(exit).toEqual(Exit.ok([1, 1]))
    expect(builds).toBe(1)
  })
})
