import { describe, expect, it } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fx } from "../../fx/index.ts"
import { Provide } from "../../provide/index.ts"
import { Service } from "../../service/index.ts"
import { Layer } from "../index.ts"

describe("Layer graph diagnostics", () => {
  it("reports a dependency with no provider in the graph", () => {
    const Config = Service.tag<{ readonly url: string }>()("Config")
    const Client = Service.tag<{ readonly url: string }>()("Client")
    const ClientLive = Layer.fx(
      Client,
      Fx.gen(function* () {
        return { url: (yield* Config).url }
      }),
    )
    const incomplete = ClientLive as Layer.Layer<"Client">
    const program = Fx.gen(function* () {
      return (yield* Client).url
    })

    const exit = Fx.runSync(Provide.layers(incomplete)(program))

    if (exit._tag !== "Defect") throw new Error(`expected Defect, got ${exit._tag}`)
    expect(exit.defect).toMatchObject({
      _tag: "MissingDependency",
      service: "Config",
      consumer: { label: "Layer.fx(Client)" },
    })
    expect(
      (exit.defect as Layer.LayerGraphError & { readonly path: ReadonlyArray<{ label: string }> }).path.map(
        ({ label }) => label,
      ),
    ).toEqual(["Layer.fx(Client)"])
  })

  it("reports dependency cycles discovered during automatic resolution", async () => {
    const Left = Service.tag<string>()("CycleLeft")
    const Right = Service.tag<string>()("CycleRight")
    const LeftLive = Layer.fx(
      Left,
      Fx.gen(function* () {
        return `left:${yield* Right}`
      }),
    )
    const RightLive = Layer.fx(
      Right,
      Fx.gen(function* () {
        return `right:${yield* Left}`
      }),
    )
    const graph = Layer.merge(LeftLive, RightLive)
    const program = Fx.gen(function* () {
      return yield* Left
    })

    const exit = await Fx.runPromise(Provide.layers(graph)(program))

    if (exit._tag !== "Defect") throw new Error(`expected Defect, got ${exit._tag}`)
    expect(exit.defect).toMatchObject({ _tag: "Cycle", servicePath: ["CycleLeft", "CycleRight", "CycleLeft"] })
  })

  it("reports distinct originating providers for one identity", () => {
    const Clock = Service.tag<{ readonly now: number }>()("Clock")
    const first = Layer.ok(Clock, { now: 1 })
    const second = Layer.ok(Clock, { now: 2 })
    const graph = Layer.merge(first, second)
    const program = Fx.gen(function* () {
      return (yield* Clock).now
    })

    const exit = Fx.runSync(Provide.layers(graph)(program))

    if (exit._tag !== "Defect") throw new Error(`expected Defect, got ${exit._tag}`)
    expect(exit.defect).toMatchObject({
      _tag: "DuplicateProvider",
      service: "Clock",
    })
    expect((exit.defect as { readonly providers: ReadonlyArray<unknown> }).providers).toHaveLength(2)
  })

  it("reports forged structural values as invalid layers", () => {
    const forged = { _tag: "Layer" } as unknown as Layer.Layer<never>
    const program = Fx.gen(function* () {
      return yield* Fx.ok(1)
    })

    const exit = Fx.runSync(Provide.layers(forged)(program))

    expect(exit).toEqual(Exit.defect({ _tag: "InvalidLayer", value: forged }))
  })

  it("allows a layer builder to suspend without changing its representation", async () => {
    const Port = Service.tag<number>()("Port")
    const graph = Layer.fx(
      Port,
      Fx.promise(() => Promise.resolve(3000)),
    )
    const program = Fx.gen(function* () {
      return yield* Port
    })

    const exit = await Fx.runPromise(Provide.layers(graph)(program))

    expect(exit).toEqual(Exit.ok(3000))
  })
})
