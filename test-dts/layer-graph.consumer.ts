import { Fx } from "@understudy-build/fx/fx"
import { Layer } from "@understudy-build/fx/layer"
import { Provide } from "@understudy-build/fx/provide"
import { Service } from "@understudy-build/fx/service"

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? (<T>() => T extends B ? 1 : 2) extends <T>() => T extends A ? 1 : 2
      ? true
      : false
    : false
type Expect<T extends true> = T

const Config = Service.tag<number>()("PackedConfig")
const Secret = Service.tag<string>()("PackedSecret")
const Extra = Service.tag<boolean>()("PackedExtra")
const Client = Service.tag<string>()("PackedClient")

const ConfigLive = Layer.ok(Config, 1)
const SecretLive = Layer.ok(Secret, "secret")
const ExtraLive = Layer.ok(Extra, true)
const ClientLive = Layer.fx(
  Client,
  Fx.gen(function* () {
    return `${yield* Config}:${yield* Secret}`
  }),
)
const partial = Layer.merge(ClientLive, ExtraLive, ConfigLive)

type _Opaque = Expect<Equal<"build" extends keyof typeof ConfigLive ? true : false, false>>
type _PartialInput = Expect<Equal<Layer.Requirements<typeof partial>, "PackedSecret">>
type _PartialOutput = Expect<Equal<Layer.Services<typeof partial>, "PackedConfig" | "PackedExtra" | "PackedClient">>

const program = Fx.gen(function* () {
  return `${yield* Config}:${yield* Secret}`
})
const residual = Provide.layers(ConfigLive)(program)
const complete = Provide.layers(ConfigLive, SecretLive)(program)
type _Residual = Expect<Equal<Fx.RequirementsOf<typeof residual>, "PackedSecret">>
type _Complete = Expect<Equal<Fx.RequirementsOf<typeof complete>, never>>
type _CompleteFx = Expect<Equal<typeof complete extends Fx.Fx<string> ? true : false, true>>

const autoWired = Layer.merge(ConfigLive, SecretLive, ClientLive)
type _AutoWiredInput = Expect<Equal<Layer.Requirements<typeof autoWired>, never>>
// @ts-expect-error Residual requirements prevent execution.
Fx.runSync(residual)
const clientProgram = Fx.gen(function* () {
  return yield* Client
})
const awaitingSecret = Provide.layers(ConfigLive, ClientLive)(clientProgram)
type _CarriesLayerInput = Expect<Equal<Fx.RequirementsOf<typeof awaitingSecret>, "PackedSecret">>
// @ts-expect-error A layer input nobody provided prevents execution.
Fx.runSync(awaitingSecret)
const outerProvided = Provide.service(Secret, "secret")(awaitingSecret)
type _OuterProvided = Expect<Equal<typeof outerProvided, Fx.Fx<string>>>
Fx.runSync(outerProvided)

void partial
void autoWired
void complete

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
type _Services = Expect<Equal<Layer.Services<typeof merged>, "PackedConfig" | "PackedClient">>
type _Error = Expect<Equal<Layer.Error<typeof merged>, "config" | "client">>
type _Requirements = Expect<Equal<Layer.Requirements<typeof merged>, "PackedSecret" | "PackedExtra">>
type _NoError = Expect<Equal<Layer.Error<typeof ConfigLive>, never>>
type _NoRequirements = Expect<Equal<Layer.Requirements<typeof ConfigLive>, never>>
