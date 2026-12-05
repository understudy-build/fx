import { describe, expect, it } from "vitest"

import { Fx, Provide, Schema, pipe } from "../../index.ts"
import type { Layer } from "../../index.ts"
import { Server } from "../index.ts"
import {
  createFolder,
  CurrentActor,
  CurrentActorLive,
  folderErrors,
  FoldersLive,
  getFolder,
  open,
  recipes,
  request,
} from "./fixture.ts"

const authenticated = Provide.layers(CurrentActorLive)
const folders = Server.prefix("/folders", [getFolder, createFolder])
const app = pipe(Server.router([folders]), Server.respond(folderErrors))

/** Serve an app on a runtime over `layer`. The type tests cover the handler's own checks. */
async function serve(routes: Fx.Fx<Response, unknown, unknown>, layer: Layer.Layer<unknown> = FoldersLive) {
  const opened = await open(layer)
  const fetch = Server.handler(routes as Fx.Fx<Response, never, never>, opened.runtime)
  return { fetch, events: opened.events, tracer: opened.tracer }
}

describe("Server routes", () => {
  it("hands decoded params and body to the handler and encodes the response through its schema", async () => {
    const { fetch } = await serve(app)

    const found = await fetch(request("/folders/folder_1"))
    expect(found.status).toBe(200)
    expect(await found.json()).toEqual({ id: "folder_1", name: "Recipes", createdAt: "2026-11-07T10:00:00.000Z" })

    const created = await fetch(
      request("/folders/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"name":"Taxes"}',
      }),
    )
    expect(created.status).toBe(201)
    expect(await created.json()).toMatchObject({ id: "folder_2", name: "Taxes" })
  })

  it("maps a domain error through Server.respond", async () => {
    const { fetch } = await serve(app)

    const missing = await fetch(request("/folders/folder_9"))
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ message: "Folder not found" })
  })

  it("answers an invalid param with 400 and the issues", async () => {
    const { fetch } = await serve(app)

    const invalid = await fetch(request("/folders/nope"))
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({
      message: "Invalid request",
      part: "params",
      issues: [{ _tag: "Check" }],
    })
  })

  it("matches static segments before params in either declaration order", async () => {
    const byTeam = Server.get("/folders/by-team/:teamId", (params) => Fx.ok(Server.json({ team: params.teamId })))
    const byId = Server.get("/folders/:folderId", (params) => Fx.ok(Server.json({ folder: params.folderId })))

    for (const routes of [
      [byId, byTeam],
      [byTeam, byId],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- each order builds its own handler.
      const { fetch } = await serve(Server.router(routes))
      // oxlint-disable-next-line no-await-in-loop -- one request per order.
      expect(await (await fetch(request("/folders/by-team/team_1"))).json()).toEqual({ team: "team_1" })
    }
  })

  it("does not let a static segment with other methods hide a param route", async () => {
    const me = Server.post("/users/me", () => Fx.ok(Server.empty(204)))
    const byId = Server.get("/users/:id", (params) => Fx.ok(Server.json({ id: params.id })))
    const { fetch } = await serve(pipe(Server.router([me, byId]), Server.respond({})))

    expect(await (await fetch(request("/users/me"))).json()).toEqual({ id: "me" })
    const removed = await fetch(request("/users/me", { method: "DELETE" }))
    expect([removed.status, removed.headers.get("allow")]).toEqual([405, "POST"])
  })

  it("throws when two routes share a method and template", () => {
    const first = Server.get("/folders", () => Fx.ok(Server.empty(204)))
    expect(() => Server.router([first, Server.get("/folders", () => Fx.ok(Server.empty(204)))])).toThrow(
      "Route is declared twice: GET /folders",
    )
  })

  it("answers a prefixed root route with and without a trailing slash", async () => {
    const list = Server.get("/", () => Fx.ok(Server.json({ folders: [] })))
    const { fetch } = await serve(Server.router([Server.prefix("/folders", [list])]))

    expect((await fetch(request("/folders"))).status).toBe(200)
    expect((await fetch(request("/folders/"))).status).toBe(200)
  })

  it("runs the GET route for HEAD and drops the body", async () => {
    const { fetch } = await serve(app)

    const head = await fetch(request("/folders/folder_1", { method: "HEAD" }))
    expect(head.status).toBe(200)
    expect(head.headers.get("content-type")).toBe("application/json; charset=utf-8")
    expect(await head.text()).toBe("")
  })
})

describe("Server built-in failures", () => {
  it("answers each built-in with its default status and body", async () => {
    const { fetch } = await serve(app)

    const notFound = await fetch(request("/nothing"))
    expect([notFound.status, await notFound.json()]).toEqual([404, { message: "Route not found" }])

    const notAllowed = await fetch(request("/folders/folder_1", { method: "DELETE" }))
    expect([notAllowed.status, notAllowed.headers.get("allow")]).toEqual([405, "GET, HEAD"])

    const unsupported = await fetch(
      request("/folders", { method: "POST", headers: { "content-type": "text/plain" }, body: "x" }),
    )
    expect(unsupported.status).toBe(415)

    const malformed = await fetch(
      request("/folders", { method: "POST", headers: { "content-type": "application/json" }, body: "{" }),
    )
    expect([malformed.status, await malformed.json()]).toMatchObject([400, { part: "body" }])
  })

  it("answers 413 without reading past the limit", async () => {
    const small = Server.post("/upload", () =>
      Fx.gen(function* () {
        yield* Server.body(Schema.unknown(), { limit: 8 })
        return Server.empty(204)
      }),
    )
    const { fetch } = await serve(pipe(Server.router([small]), Server.respond({})))
    let pulled = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        controller.enqueue(new TextEncoder().encode('"0123456789"'))
      },
    })

    const response = await fetch(
      request("/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        duplex: "half",
      } as RequestInit),
    )
    expect(response.status).toBe(413)
    expect(pulled).toBeLessThanOrEqual(2)
  })

  it("lets an entry replace a built-in default", async () => {
    const custom = pipe(
      Server.router([folders]),
      Server.respond({
        ...folderErrors,
        RouteNotFound: (error) => Server.json({ missing: error.path }, { status: 404 }),
      }),
    )
    const { fetch } = await serve(custom)

    expect(await (await fetch(request("/nothing"))).json()).toEqual({ missing: "/nothing" })
  })
})

describe("Server request decoders", () => {
  it("decodes a repeated query key as an array and coerces numbers", async () => {
    const search = Server.get("/search", () =>
      Fx.gen(function* () {
        const query = yield* Server.query(Schema.object({ tag: Schema.array(Schema.string()), limit: Schema.number() }))
        return Server.json(query)
      }),
    )
    const { fetch } = await serve(pipe(Server.router([search]), Server.respond({})))

    expect(await (await fetch(request("/search?tag=a&tag=b&limit=5"))).json()).toEqual({ tag: ["a", "b"], limit: 5 })
  })

  it("reads the body once, so text and body both see it", async () => {
    const hook = Server.post("/hooks", () =>
      Fx.gen(function* () {
        const raw = yield* Server.text()
        const event = yield* Server.body(Schema.object({ kind: Schema.string() }))
        return Server.json({ raw, kind: event.kind })
      }),
    )
    const { fetch } = await serve(pipe(Server.router([hook]), Server.respond({})))

    const response = await fetch(
      request("/hooks", { method: "POST", headers: { "content-type": "application/json" }, body: '{ "kind":"paid" }' }),
    )
    expect(await response.json()).toEqual({ raw: '{ "kind":"paid" }', kind: "paid" })
  })
})

describe("Server middleware", () => {
  it("provides request services to the routes it wraps and maps their failures", async () => {
    const whoami = Server.get("/me", () =>
      Fx.gen(function* () {
        const actor = yield* CurrentActor
        return Server.json({ userId: actor.userId })
      }),
    )
    const { fetch } = await serve(
      pipe(Server.router([Server.use(authenticated, [whoami])]), Server.respond(folderErrors)),
    )

    expect(await (await fetch(request("/me", { headers: { authorization: "Bearer token-ada" } }))).json()).toEqual({
      userId: "ada",
    })
    expect((await fetch(request("/me"))).status).toBe(401)
  })

  it("adds CORS headers to every response and answers preflights without running the app", async () => {
    const { fetch } = await serve(pipe(app, Server.cors({ origin: ["https://planner.app"], maxAge: "10 minutes" })))

    const preflight = await fetch(
      request("/folders/folder_1", {
        method: "OPTIONS",
        headers: { origin: "https://planner.app", "access-control-request-method": "GET" },
      }),
    )
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get("access-control-allow-origin")).toBe("https://planner.app")
    expect(preflight.headers.get("access-control-max-age")).toBe("600")

    const missing = await fetch(request("/nothing", { headers: { origin: "https://planner.app" } }))
    expect([missing.status, missing.headers.get("access-control-allow-origin")]).toEqual([404, "https://planner.app"])
  })
})

describe("Server.handler", () => {
  it("echoes a valid x-request-id, replaces an invalid one, and logs one line per request", async () => {
    const { fetch, events } = await serve(app)

    const kept = await fetch(request("/folders/folder_1", { headers: { "x-request-id": "req-1" } }))
    expect(kept.headers.get("x-request-id")).toBe("req-1")
    const replaced = await fetch(request("/folders/folder_1", { headers: { "x-request-id": "bad id!" } }))
    expect(replaced.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/u)

    const completed = events.filter((event) => event.message === "http.request.completed")
    expect(completed).toHaveLength(2)
    expect(completed[0]?.fields).toMatchObject({
      method: "GET",
      route: "/folders/:folderId",
      status: 200,
      requestId: "req-1",
    })
  })

  it("answers a defect with 500 and logs it with the request id", async () => {
    const broken = Server.get("/broken", () =>
      Fx.sync(() => {
        throw new Error("boom")
      }),
    )
    const { fetch, events } = await serve(pipe(Server.router([broken]), Server.respond({})))

    const response = await fetch(request("/broken", { headers: { "x-request-id": "req-2" } }))
    expect([response.status, await response.json()]).toEqual([500, { message: "Internal server error" }])
    expect(events.find((event) => event.message === "HTTP request failed")?.fields).toMatchObject({
      requestId: "req-2",
    })
  })

  it("interrupts the route when the request signal aborts", async () => {
    const released: string[] = []
    const started = Promise.withResolvers<void>()
    const slow = Server.get("/slow", () =>
      Fx.gen(function* () {
        started.resolve()
        try {
          yield* Fx.sleep("1 minute")
          return Server.empty(204)
        } finally {
          released.push("slow")
        }
      }),
    )
    const { fetch } = await serve(pipe(Server.router([slow]), Server.respond({})))
    const controller = new AbortController()

    const pending = fetch(request("/slow", { signal: controller.signal }))
    await started.promise
    controller.abort()

    expect((await pending).status).toBe(503)
    expect(released).toEqual(["slow"])
  })

  it("continues an incoming trace in the route's server span", async () => {
    const { fetch, tracer } = await serve(app)

    await fetch(
      request("/folders/folder_1", {
        headers: { traceparent: "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01" },
      }),
    )

    expect(tracer.spans[0]).toMatchObject({
      name: "GET /folders/:folderId",
      kind: "server",
      parent: { traceId: "0af7651916cd43dd8448eb211c80319c", spanId: "b7ad6b7169203331" },
    })
  })

  it("leaves the runtime open", async () => {
    const opened = await open(FoldersLive)
    const fetch = Server.handler(app, opened.runtime)
    await fetch(request("/folders/folder_1"))

    expect(await opened.runtime.runPromise(Fx.ok(recipes.name))).toEqual({ _tag: "Ok", value: "Recipes" })
  })
})
