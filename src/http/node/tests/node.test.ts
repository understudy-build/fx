import { createServer } from "node:net"

import { afterEach, describe, expect, it } from "vitest"

import { Fx, Layer, Runtime, Scope, Service, pipe } from "../../../index.ts"
import { Server } from "../../index.ts"
import { Node } from "../index.ts"

const Db = Service.tag<{ readonly query: () => Fx.Fx<string> }>()("Db")

/** A database that records its release and answers while open. */
function database(events: string[]) {
  return Layer.fx(
    Db,
    Fx.gen(function* () {
      const scope = yield* Scope.Tag
      let open = true
      yield* scope.addFinalizer(() =>
        Fx.sync(() => {
          open = false
          events.push("release db")
        }),
      )
      return {
        query: () =>
          Fx.sync(() => {
            if (!open) throw new Error("db is closed")
            return "row"
          }),
      }
    }),
  )
}

const runtimes: Array<Runtime.Runtime<never>> = []
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((runtime) => runtime.close()))
})

async function listen<R>(layer: Layer.Layer<R | Node.Key, unknown>) {
  const opened = await Runtime.open(layer)
  if (opened._tag !== "Ok") throw new Error("startup failed", { cause: opened })
  const runtime = opened.value as Runtime.Runtime<Node.Key>
  runtimes.push(runtime as unknown as Runtime.Runtime<never>)
  const address = await runtime.runPromise(
    Fx.gen(function* () {
      return yield* Node.Address
    }),
  )
  if (address._tag !== "Ok") throw new Error("no address")
  return { runtime, url: `http://${address.value.host}:${address.value.port}` }
}

const row = Server.get("/row", () =>
  Fx.gen(function* () {
    const db = yield* Db
    return Server.json({ row: yield* db.query() })
  }),
)

describe("Node.serve", () => {
  it("serves the app on the port it reports", async () => {
    const events: string[] = []
    const app = pipe(Server.router([row]), Server.respond({}))
    const { url } = await listen(pipe(Node.serve(app), Layer.provide(database(events))))

    const response = await fetch(`${url}/row`)

    expect([response.status, await response.json()]).toEqual([200, { row: "row" }])
  })

  it("sees dependencies another layer in the graph built first", async () => {
    const events: string[] = []
    const DbLive = database(events)
    const Jobs = Service.tag<{ readonly count: number }>()("Jobs")
    const JobsLive = Layer.fx(
      Jobs,
      Fx.gen(function* () {
        yield* Db
        return { count: 0 }
      }),
    )
    const app = pipe(Server.router([row]), Server.respond({}))
    const { url } = await listen(
      Layer.merge(pipe(JobsLive, Layer.provide(DbLive)), pipe(Node.serve(app), Layer.provide(DbLive))),
    )

    const response = await fetch(`${url}/row`)

    expect([response.status, await response.json()]).toEqual([200, { row: "row" }])
  })

  it("serves an app wrapped by Server.cors with its preflight and headers", async () => {
    const app = pipe(Server.router([row]), Server.respond({}), Server.cors({ origin: ["https://planner.app"] }))
    const { url } = await listen(pipe(Node.serve(app), Layer.provide(database([]))))
    const origin = { origin: "https://planner.app" }

    const preflight = await fetch(`${url}/row`, {
      method: "OPTIONS",
      headers: { ...origin, "access-control-request-method": "GET" },
    })
    const response = await fetch(`${url}/row`, { headers: origin })

    expect([preflight.status, preflight.headers.get("access-control-allow-origin")]).toEqual([
      204,
      "https://planner.app",
    ])
    expect([response.status, response.headers.get("access-control-allow-origin")]).toEqual([200, "https://planner.app"])
  })

  it("keeps a connection usable after a body the app never read", async () => {
    const app = pipe(Server.router([row]), Server.respond({}))
    const { url } = await listen(pipe(Node.serve(app), Layer.provide(database([]))))
    const body = "x".repeat(200_000)

    expect((await fetch(`${url}/unknown`, { method: "POST", body })).status).toBe(404)
    expect((await fetch(`${url}/row`, { method: "POST", body })).status).toBe(405)
    const next = await fetch(`${url}/row`, { signal: AbortSignal.timeout(2000) })
    expect(next.status).toBe(200)
  })

  it("routes a target that starts with // by its path, not as a host", async () => {
    const app = pipe(Server.router([row]), Server.respond({}))
    const { url } = await listen(pipe(Node.serve(app), Layer.provide(database([]))))
    const { request } = await import("node:http")
    const target = new URL(url)

    const status = await new Promise<number | undefined>((resolve, reject) => {
      request({ host: target.hostname, port: target.port, path: "//evil/row" }, (response) => {
        response.resume()
        resolve(response.statusCode)
      })
        .on("error", reject)
        .end()
    })

    expect(status).toBe(404)
  })

  it("fails the layer when it cannot listen and releases its dependencies", async () => {
    const taken = createServer()
    await new Promise<void>((resolve) => taken.listen(0, "localhost", resolve))
    const address = taken.address()
    const port = typeof address === "object" && address !== null ? address.port : 0
    const events: string[] = []
    const app = pipe(Server.router([row]), Server.respond({}))

    const opened = await Runtime.open(pipe(Node.serve(app, { port }), Layer.provide(database(events))))
    taken.close()

    expect(opened).toMatchObject({ _tag: "Err", error: { _tag: "ListenError" } })
    expect(events).toEqual(["release db"])
  })

  it("lets an in-flight request reach its dependencies during drain, then releases them", async () => {
    const events: string[] = []
    const started = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    const slow = Server.get("/slow", () =>
      Fx.gen(function* () {
        started.resolve()
        yield* Fx.promise(() => finish.promise)
        const db = yield* Db
        return Server.json({ row: yield* db.query() })
      }),
    )
    const app = pipe(Server.router([slow]), Server.respond({}))
    const { runtime, url } = await listen(
      pipe(Node.serve(app, { drain: "5 seconds" }), Layer.provide(database(events))),
    )

    const pending = fetch(`${url}/slow`)
    await started.promise
    const closed = runtime.close().then(() => events.push("closed"))
    setTimeout(() => finish.resolve(), 20)

    const response = await pending
    expect([response.status, await response.json()]).toEqual([200, { row: "row" }])
    await closed
    expect(events).toEqual(["release db", "closed"])
  })

  it("interrupts requests that outlast the drain and answers them 503", async () => {
    const released: string[] = []
    const started = Promise.withResolvers<void>()
    const stuck = Server.get("/stuck", () =>
      Fx.gen(function* () {
        started.resolve()
        try {
          yield* Fx.sleep("1 minute")
          return Server.empty(204)
        } finally {
          released.push("stuck")
        }
      }),
    )
    const app = pipe(Server.router([stuck]), Server.respond({}))
    const { runtime, url } = await listen(Node.serve(app, { drain: "20 millis" }))

    const pending = fetch(`${url}/stuck`)
    await started.promise
    await runtime.close()

    expect((await pending).status).toBe(503)
    expect(released).toEqual(["stuck"])
  })

  it("interrupts a route when its client disconnects", async () => {
    const released = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    const stuck = Server.get("/stuck", () =>
      Fx.gen(function* () {
        started.resolve()
        try {
          yield* Fx.sleep("1 minute")
          return Server.empty(204)
        } finally {
          released.resolve()
        }
      }),
    )
    const app = pipe(Server.router([stuck]), Server.respond({}))
    const { url } = await listen(Node.serve(app))
    const controller = new AbortController()

    const pending = fetch(`${url}/stuck`, { signal: controller.signal }).catch(() => "aborted")
    await started.promise
    controller.abort()

    await released.promise
    expect(await pending).toBe("aborted")
  })
})
