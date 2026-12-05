import { expectTypeOf, it } from "vitest"

import { Fx, Provide, Schema, pipe } from "../../index.ts"
import type { Runtime } from "../../index.ts"
import { Server } from "../index.ts"
import { CurrentActor, CurrentActorLive, FolderParams, Folders } from "./fixture.ts"
import type { Folder, FolderNotFound } from "./fixture.ts"

declare const runtime: Runtime.Runtime<"Folders">
declare const folder: Folder

const authenticated = Provide.layers(CurrentActorLive)

it("types handler params from the path template", () => {
  Server.get("/teams/:teamId/folders/:folderId", (params) => {
    expectTypeOf(params).toEqualTypeOf<{ readonly teamId: string; readonly folderId: string }>()
    return Fx.ok(Server.empty(204))
  })
})

it("checks the params schema against the template in both directions", () => {
  expectTypeOf(Server.params).toBeFunction()
  Server.get("/:folderId", (params) =>
    Fx.gen(function* () {
      yield* Server.params(FolderParams, params)
      return Server.empty(204)
    }),
  )
  Server.get("/:id", (params) =>
    Fx.gen(function* () {
      // @ts-expect-error The schema names folderId; the template names id.
      yield* Server.params(FolderParams, params)
      return Server.empty(204)
    }),
  )
})

it("keeps each route's channels on the router", () => {
  const route = Server.get("/:folderId", (params) =>
    Fx.gen(function* () {
      const { folderId } = yield* Server.params(FolderParams, params)
      return Server.json(yield* (yield* Folders).getById(folderId), {
        schema: Schema.object({ name: Schema.string() }),
      })
    }),
  )
  const app = Server.router([route])

  expectTypeOf<Fx.ErrorOf<typeof app>["_tag"]>().toEqualTypeOf<
    "FolderNotFound" | "InvalidRequest" | "RouteNotFound" | "MethodNotAllowed"
  >()
  expectTypeOf<Fx.RequirementsOf<typeof app>>().toEqualTypeOf<"Folders" | Server.Key>()
})

it("requires a handler for every domain error and none for built-in failures", () => {
  const app = {} as Fx.Fx<Response, FolderNotFound | Server.RouteNotFound, "Folders">

  const handled = pipe(app, Server.respond({ FolderNotFound: (error) => Server.json({ id: error.folderId }) }))
  expectTypeOf(handled).toEqualTypeOf<Fx.Fx<Response, never, "Folders">>()

  // @ts-expect-error FolderNotFound has no default response.
  pipe(app, Server.respond({}))
  // @ts-expect-error The app cannot raise Unauthenticated.
  pipe(app, Server.respond({ FolderNotFound: () => Server.empty(404), Unauthenticated: () => Server.empty(401) }))
  Server.respond(app, { FolderNotFound: () => Server.empty(404), RouteNotFound: () => Server.empty(404) })
})

it("refuses to map errors without a literal _tag", () => {
  expectTypeOf(() => {
    // @ts-expect-error A string error has no tag to key a handler on.
    pipe({} as Fx.Fx<Response, "oops">, Server.respond({}))
    // @ts-expect-error A string-typed _tag cannot be listed exhaustively.
    pipe({} as Fx.Fx<Response, { readonly _tag: string }>, Server.respond({}))
  }).toBeFunction()
})

it("removes what middleware provides and adds what it needs", () => {
  const whoami = Server.get("/me", () =>
    Fx.gen(function* () {
      const actor = yield* CurrentActor
      return Server.json({ userId: actor.userId })
    }),
  )
  const app = Server.router(Server.use(authenticated, [whoami]))

  expectTypeOf<Fx.RequirementsOf<typeof app>>().toEqualTypeOf<Server.Key>()
  expectTypeOf<Fx.ErrorOf<typeof app>["_tag"]>().toEqualTypeOf<"Unauthenticated" | Server.RouterError<[]>["_tag"]>()
})

it("serves only an app that cannot fail, on a runtime that provides its services", () => {
  // Type-check these calls without running them: some would throw on the values this test declares.
  expectTypeOf(() => {
    Server.handler({} as Fx.Fx<Response, never, "Folders" | Server.Key>, runtime)
    // @ts-expect-error FolderNotFound is not mapped to a response.
    Server.handler({} as Fx.Fx<Response, FolderNotFound, Server.Key>, runtime)
    // @ts-expect-error The runtime does not provide Teams.
    Server.handler({} as Fx.Fx<Response, never, "Teams" | Server.Key>, runtime)
  }).toBeFunction()
})

it("encodes through a schema or accepts JSON only", () => {
  // Type-check these calls without running them: some would throw on the values this test declares.
  expectTypeOf(() => {
    Server.json(folder, { schema: Schema.object({ name: Schema.string(), createdAt: Schema.date() }) })
    Server.json({ name: "Recipes", tags: ["food"] })
    // @ts-expect-error A Date is not JSON; pass a schema that encodes it.
    Server.json({ createdAt: new Date() })
  }).toBeFunction()
})

it("accepts static prefixes only", () => {
  const route = Server.get("/", () => Fx.ok(Server.empty(204)))
  // Type-check these calls without running them: some would throw on the values this test declares.
  expectTypeOf(() => {
    Server.prefix("/folders", [route])
    // @ts-expect-error A prefix cannot hold params.
    Server.prefix("/teams/:teamId", [route])
  }).toBeFunction()
})
