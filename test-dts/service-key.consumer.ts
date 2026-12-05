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

type Endpoint = { readonly url: string }

const Primary = Service.tag<Endpoint>()("Primary")
const Replica = Service.tag<Endpoint>()("Replica")
const PrimaryAgain = Service.tag<Endpoint>()("Primary")

type _PrimaryValue = Expect<Equal<Service.Value<typeof Primary>, Endpoint>>
type _PrimaryKey = Expect<Equal<Service.Key<typeof Primary>, "Primary">>
type _SameKeySameService = Expect<Equal<typeof Primary, typeof PrimaryAgain>>

const workflow = Fx.gen(function* () {
  return [yield* Primary, yield* Replica] as const
})

type _WorkflowRequirements = Expect<Equal<Fx.RequirementsOf<typeof workflow>, "Primary" | "Replica">>

const primaryProvided = Provide.service(PrimaryAgain, { url: "primary" })(workflow)
type _RemainingRequirement = Expect<Equal<Fx.RequirementsOf<typeof primaryProvided>, "Replica">>

const primaryLayer = Layer.ok(Primary, { url: "primary" })
const replicaLayer = Layer.fx(
  Replica,
  Fx.gen(function* () {
    yield* Primary
    return { url: "replica" }
  }),
)
type _LayerOutput = Expect<Equal<Layer.Services<typeof primaryLayer>, "Primary">>
type _LayerInput = Expect<Equal<Layer.Requirements<typeof replicaLayer>, "Primary">>

const widened: string = "Widened"
// @ts-expect-error A service key must be one string literal.
Service.tag<Endpoint>()(widened)

void primaryProvided
