import { describe, expect, expectTypeOf, it } from "vitest"

import { Fx, Layer, Runtime, Scope, Service, pipe } from "../../index.ts"

const Config = Service.tag<{ readonly url: string }>()("Config")
const Db = Service.tag<{ readonly url: string }>()("Db")
const Server = Service.tag<{ readonly port: number }>()("Server")

/** A layer that records when it acquires and releases. */
function resource<Self, K extends string>(
  tag: Service.Tag<Self, K>,
  name: string,
  events: string[],
  value: Self,
): Layer.Layer<K> {
  return Layer.fx(
    tag,
    Fx.gen(function* () {
      const scope = yield* Scope.Tag
      events.push(`acquire ${name}`)
      yield* scope.addFinalizer(() => Fx.sync(() => void events.push(`release ${name}`)))
      return value
    }),
  )
}

describe("Layer.provide", () => {
  it("builds dependencies first and releases them last, even when the layer never asks for them", async () => {
    const events: string[] = []
    const ServerLive = pipe(
      resource(Server, "server", events, { port: 4000 }),
      Layer.provide(resource(Db, "db", events, { url: "postgres://db" })),
    )

    const opened = await Runtime.open(ServerLive)
    if (opened._tag !== "Ok") throw new Error("startup failed")
    await opened.value.close()

    expect(events).toEqual(["acquire db", "acquire server", "release server", "release db"])
  })

  it("gives the layer its dependencies' services", async () => {
    const ServerLive = Layer.provide(
      Layer.fx(
        Server,
        Fx.gen(function* () {
          const db = yield* Db
          return { port: db.url.length }
        }),
      ),
      Layer.ok(Db, { url: "postgres://db" }),
    )

    const opened = await Runtime.open(ServerLive)
    if (opened._tag !== "Ok") throw new Error("startup failed")
    const exit = await opened.value.runPromise(
      Fx.gen(function* () {
        return (yield* Server).port
      }),
    )

    expect(exit).toEqual({ _tag: "Ok", value: 13 })
    await opened.value.close()
  })

  it("does not start the layer when a dependency fails, and releases what was built", async () => {
    const events: string[] = []
    const ServerLive = pipe(
      resource(Server, "server", events, { port: 4000 }),
      Layer.provide(Layer.merge(resource(Config, "config", events, { url: "x" }), Layer.err("db down" as const))),
    )

    const opened = await Runtime.open(ServerLive)

    expect(opened).toMatchObject({ _tag: "Err", error: "db down" })
    expect(events).toEqual(["acquire config", "release config"])
  })

  it("builds a dependency once when two layers in one graph need it", async () => {
    const events: string[] = []
    const DbLive = resource(Db, "db", events, { url: "postgres://db" })
    const Jobs = Service.tag<{ readonly count: number }>()("Jobs")

    const opened = await Runtime.open(
      Layer.merge(
        pipe(resource(Server, "server", events, { port: 4000 }), Layer.provide(DbLive)),
        pipe(resource(Jobs, "jobs", events, { count: 0 }), Layer.provide(DbLive)),
      ),
    )
    if (opened._tag !== "Ok") throw new Error("startup failed")
    await opened.value.close()

    expect(events.filter((event) => event === "acquire db")).toHaveLength(1)
  })

  it("leaves requirements the dependencies do not meet to the outer graph", async () => {
    const DbLive = Layer.fx(
      Db,
      Fx.gen(function* () {
        return { url: (yield* Config).url }
      }),
    )
    const ServerLive = pipe(
      Layer.fx(
        Server,
        Fx.gen(function* () {
          return { port: (yield* Db).url.length }
        }),
      ),
      Layer.provide(DbLive),
    )

    expectTypeOf(ServerLive).toEqualTypeOf<Layer.Layer<"Server", never, "Config">>()
    const opened = await Runtime.open(Layer.merge(Layer.ok(Config, { url: "pg" }), ServerLive))
    if (opened._tag !== "Ok") throw new Error("startup failed")
    expect(
      await opened.value.runPromise(
        Fx.gen(function* () {
          return (yield* Server).port
        }),
      ),
    ).toEqual({ _tag: "Ok", value: 2 })
    await opened.value.close()
  })

  it("keeps dependency outputs out of the result", () => {
    const ServerLive = Layer.provide(Layer.ok(Server, { port: 1 }), Layer.ok(Db, { url: "pg" }))

    expectTypeOf(ServerLive).toEqualTypeOf<Layer.Layer<"Server">>()
  })
})
