import { describe, expect, it } from "vitest"

import { Exit } from "../../exit/index.ts"
import { Fx } from "../../fx/index.ts"
import { Provide } from "../../provide/index.ts"
import { Scope } from "../../scope/index.ts"
import { Service } from "../../service/index.ts"
import { Layer } from "../index.ts"

describe("Layer graph edge cases", () => {
  it("keeps automatic dependency resolution stable across argument permutations", () => {
    const Left = Service.tag<number>()("PermutationLeft")
    const Right = Service.tag<string>()("PermutationRight")
    const left = Layer.ok(Left, 1)
    const right = Layer.ok(Right, "two")
    const program = Fx.gen(function* () {
      return [yield* Left, yield* Right] as const
    })

    const forward = Fx.runSync(Provide.layers(Layer.merge(left, right))(program))
    const reverse = Fx.runSync(Provide.layers(Layer.merge(right, left))(program))

    expect(forward).toEqual(Exit.ok([1, "two"]))
    expect(reverse).toEqual(forward)
  })

  it("accepts undefined as a present dependency value", () => {
    const Token = Service.tag<undefined>()("UndefinedToken")
    const Consumer = Service.tag<boolean>()("UndefinedConsumer")
    const graph = Layer.merge(
      Layer.fx(
        Consumer,
        Fx.gen(function* () {
          return (yield* Token) === undefined
        }),
      ),
      Layer.ok(Token, undefined),
    )
    const program = Fx.gen(function* () {
      return yield* Consumer
    })

    expect(Fx.runSync(Provide.layers(graph)(program))).toEqual(Exit.ok(true))
  })

  it("builds a partially provided graph after its residual inputs are supplied", () => {
    const Config = Service.tag<{ readonly secret: string }>()("PartialConfig")
    const Secret = Service.tag<string>()("PartialSecret")
    const Port = Service.tag<number>()("PartialPort")
    const Client = Service.tag<string>()("PartialClient")
    const ConfigFromSecret = Layer.fx(
      Config,
      Fx.gen(function* () {
        return { secret: yield* Secret }
      }),
    )
    const ClientLive = Layer.fx(
      Client,
      Fx.gen(function* () {
        return `${(yield* Config).secret}:${yield* Port}`
      }),
    )
    const partial = Layer.merge(ClientLive, ConfigFromSecret)
    const complete = Layer.merge(Layer.ok(Port, 443), partial, Layer.ok(Secret, "token"))
    const program = Fx.gen(function* () {
      return yield* Client
    })

    expect(Fx.runSync(Provide.layers(complete)(program))).toEqual(Exit.ok("token:443"))
  })

  it("lifts a synchronous consumer when its inferred provider is asynchronous", async () => {
    const Config = Service.tag<number>()("AsyncDependencyConfig")
    const Client = Service.tag<string>()("SyncDependencyClient")
    const ConfigLive = Layer.fx(
      Config,
      Fx.gen(function* () {
        yield* Fx.yieldNow()
        return 42
      }),
    )
    const ClientLive = Layer.fx(
      Client,
      Fx.gen(function* () {
        return `client:${yield* Config}`
      }),
    )
    const provided = Provide.layers(
      ClientLive,
      ConfigLive,
    )(
      Fx.gen(function* () {
        return yield* Client
      }),
    )

    await expect(Fx.runPromise(provided)).resolves.toEqual(Exit.ok("client:42"))
  })

  it("makes inferred providers available to deferred scoped finalizers", () => {
    const Token = Service.tag<string>()("FinalizerToken")
    const Resource = Service.tag<{ readonly acquired: true }>()("FinalizerResource")
    let releasedWith: string | undefined
    const ResourceLive = Layer.fx(
      Resource,
      Fx.gen(function* () {
        const scope = yield* Scope.Tag
        yield* scope.addFinalizer(() =>
          Fx.gen(function* () {
            releasedWith = yield* Token
          }),
        )
        return { acquired: true } as const
      }),
    )
    const graph = Layer.merge(ResourceLive, Layer.ok(Token, "token"))
    const program = Fx.gen(function* () {
      return (yield* Resource).acquired
    })

    expect(Fx.runSync(Provide.layers(graph)(program))).toEqual(Exit.ok(true))
    expect(releasedWith).toBe("token")
  })

  it("resolves Scope.Tag inside nested runtime instructions of a scoped builder", () => {
    const Resource = Service.tag<{ readonly acquired: true }>()("NestedScopeResource")
    let released = false
    const ResourceLive = Layer.fx(
      Resource,
      Fx.gen(function* () {
        const registered = yield* Fx.exit(
          Fx.gen(function* () {
            const scope = yield* Scope.Tag
            yield* scope.addFinalizer(() =>
              Fx.sync(() => {
                released = true
              }),
            )
          }),
        )
        expect(registered).toEqual(Exit.ok(undefined))
        return { acquired: true } as const
      }),
    )
    const program = Fx.gen(function* () {
      return (yield* Resource).acquired
    })

    expect(Fx.runSync(Provide.layers(ResourceLive)(program))).toEqual(Exit.ok(true))
    expect(released).toBe(true)
  })

  it("builds a later sibling provider requested inside a nested runtime instruction", () => {
    const Token = Service.tag<string>()("NestedSiblingToken")
    const Client = Service.tag<string>()("NestedSiblingClient")
    const ClientLive = Layer.fx(
      Client,
      Fx.gen(function* () {
        const token = yield* Fx.exit(Token)
        return token._tag === "Ok" ? `client:${token.value}` : `client:${token._tag}`
      }),
    )
    // Token is listed after its consumer so it is only built through lazy lookup.
    const graph = Layer.merge(ClientLive, Layer.ok(Token, "token"))

    expect(Fx.runSync(Provide.layers(graph)(Client))).toEqual(Exit.ok("client:token"))
  })

  it("reuses a lazily built sibling from an older Context snapshot", async () => {
    const Token = Service.tag<string>()("SnapshotToken")
    const Client = Service.tag<readonly [string, string]>()("SnapshotClient")
    let builds = 0
    const ClientLive = Layer.fx(
      Client,
      Fx.gen(function* () {
        yield* Fx.yieldNow()
        const first = yield* Token
        yield* Fx.yieldNow()
        return [first, yield* Token] as const
      }),
    )
    const TokenLive = Layer.fx(
      Token,
      Fx.gen(function* () {
        builds += 1
        return yield* Fx.ok("token")
      }),
    )

    const exit = await Fx.runPromise(Provide.layers(ClientLive, TokenLive)(Client))

    expect(exit).toEqual(Exit.ok(["token", "token"]))
    expect(builds).toBe(1)
  })

  it("leaves unrelated effect requirements for later provision", () => {
    const Config = Service.tag<number>()("ResidualConfig")
    const Secret = Service.tag<string>()("ResidualSecret")
    const program = Fx.gen(function* () {
      return `${yield* Config}:${yield* Secret}`
    })
    const residual = Provide.layers(Layer.ok(Config, 1))(program)
    const complete = Provide.service(Secret, "secret")(residual)

    expect(Fx.runSync(complete)).toEqual(Exit.ok("1:secret"))
  })

  it("treats an empty merge and empty Provide.layers as synchronous identities", () => {
    const program = Fx.gen(function* () {
      return yield* Fx.ok(42)
    })

    const throughLayer = Provide.layers(Layer.merge())(program)
    const throughLayers = Provide.layers()(program)

    expect(Fx.runSync(throughLayer)).toEqual(Exit.ok(42))
    expect(Fx.runSync(throughLayers)).toEqual(Exit.ok(42))
  })
})
