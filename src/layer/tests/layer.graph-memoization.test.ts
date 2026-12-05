import { describe, expect, it } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fx } from "../../fx/index.ts"
import { Provide } from "../../provide/index.ts"
import { Service } from "../../service/index.ts"
import { Layer } from "../index.ts"

const makeSyncDiamond = <E>(effect: Fx.Fx<{ readonly instance: number }, E>) => {
  const Database = Service.tag<{ readonly instance: number }>()("MemoDatabase")
  const Left = Service.tag<number>()("MemoLeft")
  const Right = Service.tag<number>()("MemoRight")
  const DatabaseLive = Layer.fx(Database, effect)
  const LeftLive = Layer.fx(
    Left,
    Fx.gen(function* () {
      return (yield* Database).instance
    }),
  )
  const RightLive = Layer.fx(
    Right,
    Fx.gen(function* () {
      return (yield* Database).instance
    }),
  )
  return {
    graph: Layer.merge(LeftLive, DatabaseLive, RightLive),
    program: Fx.gen(function* () {
      return [yield* Left, yield* Right] as const
    }),
  }
}

const makeAsyncDiamond = <E>(effect: Fx.Fx<{ readonly instance: number }, E>) => {
  const Database = Service.tag<{ readonly instance: number }>()("AsyncMemoDatabase")
  const Left = Service.tag<number>()("AsyncMemoLeft")
  const Right = Service.tag<number>()("AsyncMemoRight")
  const DatabaseLive = Layer.fx(Database, effect)
  const LeftLive = Layer.fx(
    Left,
    Fx.gen(function* () {
      return (yield* Database).instance
    }),
  )
  const RightLive = Layer.fx(
    Right,
    Fx.gen(function* () {
      return (yield* Database).instance
    }),
  )
  return {
    graph: Layer.merge(RightLive, DatabaseLive, LeftLive),
    program: Fx.gen(function* () {
      return [yield* Left, yield* Right] as const
    }),
  }
}

describe("Layer graph memoization", () => {
  it("rebuilds a repeated node once for each graph run", () => {
    const Counter = Service.tag<{ readonly instance: number }>()("Counter")
    let builds = 0
    const CounterLive = Layer.fx(
      Counter,
      Fx.gen(function* () {
        builds += 1
        return yield* Fx.ok({ instance: builds })
      }),
    )
    const graph = Layer.merge(CounterLive, CounterLive)
    const program = Fx.gen(function* () {
      return (yield* Counter).instance
    })
    const provided = Provide.layers(graph)(program)

    expect(Fx.runSync(provided)).toEqual(Exit.ok(1))
    expect(Fx.runSync(provided)).toEqual(Exit.ok(2))
    expect(builds).toBe(2)
  })

  it("does not retry a shared typed failure within one run", () => {
    const failure = { _tag: "DatabaseUnavailable" } as const
    let builds = 0
    const { graph, program } = makeSyncDiamond(
      Fx.gen(function* () {
        builds += 1
        return yield* Fx.err(failure)
      }),
    )

    const exit = Fx.runSync(Provide.layers(graph)(program))

    expect(exit).toEqual(Exit.err(failure))
    expect(builds).toBe(1)
  })

  it("does not retry a shared defect within one run", () => {
    const defect = new Error("database construction defect")
    let builds = 0
    const { graph, program } = makeSyncDiamond(
      Fx.sync(() => {
        builds += 1
        throw defect
      }),
    )

    const exit = Fx.runSync(Provide.layers(graph)(program))

    expect(exit).toEqual(Exit.defect(defect))
    expect(builds).toBe(1)
  })

  it("interrupts one in-flight shared build without starting another", async () => {
    let builds = 0
    let signalStarted: () => void = () => {}
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve
    })
    const { graph, program } = makeAsyncDiamond(
      Fx.gen(function* () {
        builds += 1
        signalStarted()
        while (true) yield* Fx.yieldNow()
      }),
    )
    const fiber = Fx.runFork(Provide.layers(graph)(program))

    await started
    const exit = await fiber.interrupt()

    expect(exit._tag).toBe("Interrupted")
    expect(builds).toBe(1)
  })
})
