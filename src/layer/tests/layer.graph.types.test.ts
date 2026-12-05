import { expectTypeOf, it } from "vitest"

import { Fx } from "../../fx/index.ts"
import { Provide } from "../../provide/index.ts"
import { Service } from "../../service/index.ts"
import { Layer } from "../index.ts"

const Config = Service.tag<number>()("GraphTypeConfig")
const Secret = Service.tag<string>()("GraphTypeSecret")
const Extra = Service.tag<boolean>()("GraphTypeExtra")
const Client = Service.tag<string>()("GraphTypeClient")

const ConfigLive = Layer.ok(Config, 1)
const SecretLive = Layer.ok(Secret, "secret")
const ExtraLive = Layer.ok(Extra, true)
const ClientLive = Layer.fx(
  Client,
  Fx.gen(function* () {
    return `${yield* Config}:${yield* Secret}`
  }),
)

it("automatically satisfies merge inputs from sibling outputs", () => {
  const _types = () => {
    const partial = Layer.merge(ConfigLive, ClientLive)
    expectTypeOf<Layer.Requirements<typeof partial>>().toEqualTypeOf<"GraphTypeSecret">()
    expectTypeOf<Layer.Services<typeof partial>>().toEqualTypeOf<"GraphTypeConfig" | "GraphTypeClient">()

    const twoConsumers = Layer.merge(
      ConfigLive,
      Layer.fx(
        Client,
        Fx.gen(function* () {
          return String(yield* Config)
        }),
      ),
      Layer.fx(
        Extra,
        Fx.gen(function* () {
          return (yield* Config) > 0
        }),
      ),
    )
    expectTypeOf<Layer.Requirements<typeof twoConsumers>>().toEqualTypeOf<never>()
  }
  void _types
})

it("keeps only inputs not provided anywhere in the merged graph", () => {
  const _types = () => {
    const partial = Layer.merge(ConfigLive, ExtraLive, ClientLive)
    expectTypeOf<Layer.Requirements<typeof partial>>().toEqualTypeOf<"GraphTypeSecret">()
    expectTypeOf<Layer.Services<typeof partial>>().toEqualTypeOf<
      "GraphTypeConfig" | "GraphTypeExtra" | "GraphTypeClient"
    >()

    const ConfigFromSecret = Layer.fx(
      Config,
      Fx.gen(function* () {
        return (yield* Secret).length
      }),
    )
    const dependencyWithInput = Layer.merge(
      ConfigFromSecret,
      Layer.fx(
        Client,
        Fx.gen(function* () {
          return String(yield* Config)
        }),
      ),
    )
    expectTypeOf<Layer.Requirements<typeof dependencyWithInput>>().toEqualTypeOf<"GraphTypeSecret">()
  }
  void _types
})

it("preserves residual effect requirements through Provide.layers", () => {
  const program = Fx.gen(function* () {
    return `${yield* Config}:${yield* Secret}`
  })
  const partiallyProvided = Provide.layers(ConfigLive)(program)
  const fullyProvided = Provide.layers(ConfigLive, SecretLive)(program)
  const asyncProvided = Provide.layers(
    Layer.fx(
      Config,
      Fx.gen(function* () {
        return yield* Fx.ok(1)
      }),
    ),
  )(program)

  expectTypeOf(partiallyProvided).toEqualTypeOf<Fx.Fx<string, never, "GraphTypeSecret">>()
  expectTypeOf(fullyProvided).toEqualTypeOf<Fx.Fx<string>>()
  expectTypeOf(asyncProvided).toEqualTypeOf<Fx.Fx<string, never, "GraphTypeSecret">>()

  const _negative = () => {
    // @ts-expect-error Residual requirements keep an effect from being runnable.
    Fx.runSync(partiallyProvided)
    const autoWired = Provide.layers(
      ConfigLive,
      SecretLive,
      ClientLive,
    )(
      Fx.gen(function* () {
        return yield* Client
      }),
    )
    expectTypeOf(autoWired).toEqualTypeOf<Fx.Fx<string>>()
  }
  void _negative
})

it("extracts all three channels from a merged layer", () => {
  const first = Layer.fx(Config, Fx.err("config" as const))
  const second = Layer.fx(
    Client,
    Fx.gen(function* () {
      yield* Secret
      yield* Extra
      return yield* Fx.err("client" as const)
    }),
  )
  const merged = Layer.merge(first, second)
  expectTypeOf<Layer.Services<typeof merged>>().toEqualTypeOf<"GraphTypeConfig" | "GraphTypeClient">()
  expectTypeOf<Layer.Error<typeof merged>>().toEqualTypeOf<"config" | "client">()
  expectTypeOf<Layer.Requirements<typeof merged>>().toEqualTypeOf<"GraphTypeSecret" | "GraphTypeExtra">()
  expectTypeOf<Layer.Services<typeof ConfigLive>>().toEqualTypeOf<"GraphTypeConfig">()
  expectTypeOf<Layer.Error<typeof ConfigLive>>().toEqualTypeOf<never>()
  expectTypeOf<Layer.Requirements<typeof ConfigLive>>().toEqualTypeOf<never>()
  expectTypeOf<Layer.Services<string>>().toEqualTypeOf<never>()
  expectTypeOf<Layer.Error<string>>().toEqualTypeOf<never>()
  expectTypeOf<Layer.Requirements<string>>().toEqualTypeOf<never>()
})
