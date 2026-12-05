import { describe, expect, expectTypeOf, it } from "vitest"

import { Fx } from "../../fx/index.ts"
import { Layer } from "../../layer/index.ts"
import { Service } from "../../service/index.ts"
import { Provide } from "../index.ts"

describe("service provision by key", () => {
  it("provides a service through any tag with its key", () => {
    type Endpoint = { readonly url: string }
    const Primary = Service.tag<Endpoint>()("Endpoint")
    const Again = Service.tag<Endpoint>()("Endpoint")

    const workflow = Fx.gen(function* () {
      return yield* Primary
    })
    const provided = Provide.service(Again, { url: "primary" })(workflow)

    expectTypeOf(workflow).toMatchTypeOf<Fx.Fx<Endpoint, never, "Endpoint">>()
    expectTypeOf(provided).toMatchTypeOf<Fx.Fx<Endpoint>>()
    expect(Fx.runSync(provided)).toEqual({ _tag: "Ok", value: { url: "primary" } })
  })

  it("resolves an undefined implementation through service and layer provision", () => {
    const Optional = Service.tag<undefined>()("Optional")
    const workflow = Fx.gen(function* () {
      return yield* Optional
    })

    expect(Fx.runSync(Provide.service(Optional, undefined)(workflow))).toEqual({ _tag: "Ok", value: undefined })
    expect(Fx.runSync(Provide.layers(Layer.ok(Optional, undefined))(workflow))).toEqual({
      _tag: "Ok",
      value: undefined,
    })
  })

  it("resolves a tag created by another copy of the package", () => {
    const Clock = Service.tag<number>()("Clock")
    const foreign = { _tag: "Service", key: "Clock" }
    const workflow = Fx.gen(function* () {
      return (yield foreign as never) as number
    })

    expect(Fx.runSync(Provide.service(Clock, 42)(workflow))).toEqual({ _tag: "Ok", value: 42 })
  })
})
