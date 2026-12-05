import { describe, expect, it } from "vitest"

import { Data, Fx, Provide, Schema, pipe } from "../../index.ts"
import { Api, Client, Server } from "../index.ts"
import {
  CreateFolder,
  CurrentActorLive,
  Folder,
  FolderId,
  FolderNotFound,
  FolderParams,
  Folders,
  FoldersLive,
  open,
  recipes,
  Unauthenticated,
} from "./fixture.ts"

class NotAMember extends Data.TaggedError("NotAMember")<{ readonly folderId: FolderId }> {}

// The contract module: the server and the web client both import it.
const getFolder = Api.get("/api/v1/folders/:folderId", {
  params: FolderParams,
  success: Folder,
  errors: {
    FolderNotFound: { status: 404, schema: Schema.error(FolderNotFound, { folderId: FolderId }) },
    Unauthenticated: { status: 401, schema: Schema.error(Unauthenticated, {}) },
  },
})
const createFolder = Api.post("/api/v1/folders", {
  body: CreateFolder,
  success: Folder,
  status: 201,
  operationId: "createFolder",
  errors: { Unauthenticated: { status: 401, schema: Schema.error(Unauthenticated, {}) } },
})

const authenticated = Provide.layers(CurrentActorLive)
const getFolderRoute = Api.implement(getFolder, ({ params }) =>
  Fx.gen(function* () {
    if (params.folderId === "folder_secret") return yield* new NotAMember({ folderId: params.folderId })
    return yield* (yield* Folders).getById(params.folderId)
  }),
)
const createFolderRoute = Api.implement(createFolder, ({ body }) =>
  Fx.gen(function* () {
    return yield* (yield* Folders).create(body.name)
  }),
)

const app = pipe(
  Server.router(Server.use(authenticated, [getFolderRoute, createFolderRoute])),
  Server.respond({ NotAMember: () => Server.json({ message: "Forbidden" }, { status: 403 }) }),
)

/** The client calls the real server in-process: its fetch is the server's fetch handler. */
async function connect(options: { readonly token?: string } = { token: "token-ada" }) {
  const { token } = options
  const { runtime } = await open(FoldersLive)
  const fetch = Server.handler(app, runtime)
  const client = Client.layer({
    url: "http://planner.test",
    fetch,
    ...(token === undefined ? {} : { headers: () => Fx.ok({ authorization: `Bearer ${token}` }) }),
  })
  return {
    fetch,
    call: <A, E>(fx: Fx.Fx<A, E, Client.Key>) => Fx.runPromise(pipe(fx, Provide.layers(client))),
  }
}

describe("Api", () => {
  it("decodes the success body the server encoded, through the same schema", async () => {
    const { call } = await connect()

    const exit = await call(Api.call(getFolder, { params: { folderId: recipes.id } }))

    expect(exit).toEqual({ _tag: "Ok", value: recipes })
    expect(exit._tag === "Ok" && exit.value.createdAt).toBeInstanceOf(Date)
  })

  it("encodes the body and answers with the contract's status", async () => {
    const { call, fetch } = await connect()

    const exit = await call(Api.call(createFolder, { body: { name: "Taxes" } }))
    expect(exit).toMatchObject({ _tag: "Ok", value: { id: "folder_2", name: "Taxes" } })

    const raw = await fetch(
      new Request("http://planner.test/api/v1/folders", {
        method: "POST",
        headers: { authorization: "Bearer token-ada", "content-type": "application/json" },
        body: '{"name":"Taxes"}',
      }),
    )
    expect(raw.status).toBe(201)
  })

  it("fails the call with the same tagged error the handler raised", async () => {
    const { call, fetch } = await connect()
    const folderId = "folder_9" as FolderId

    const exit = await call(Api.call(getFolder, { params: { folderId } }))
    expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "FolderNotFound", folderId } })
    expect(exit._tag === "Err" && exit.error).toBeInstanceOf(FolderNotFound)

    const raw = await fetch(
      new Request("http://planner.test/api/v1/folders/folder_9", { headers: { authorization: "Bearer token-ada" } }),
    )
    expect([raw.status, await raw.json()]).toEqual([404, { _tag: "FolderNotFound", folderId: "folder_9" }])
  })

  it("encodes a listed error that middleware raised through the contract", async () => {
    const { call } = await connect({})

    const exit = await call(Api.call(getFolder, { params: { folderId: recipes.id } }))

    expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "Unauthenticated" } })
    expect(exit._tag === "Err" && exit.error).toBeInstanceOf(Unauthenticated)
  })

  it("fails with StatusError for an error the contract does not list", async () => {
    const { call } = await connect()

    const exit = await call(Api.call(getFolder, { params: { folderId: "folder_secret" as FolderId } }))

    expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "StatusError", status: 403 } })
  })

  it("answers 400 when a request bypasses the client with an invalid part", async () => {
    const { fetch } = await connect()

    const response = await fetch(
      new Request("http://planner.test/api/v1/folders/team_1", { headers: { authorization: "Bearer token-ada" } }),
    )

    expect([response.status, await response.json()]).toMatchObject([400, { part: "params" }])
  })

  it("documents parts, success, listed errors and built-in statuses", () => {
    const document = Api.openapi([getFolder, createFolder], { info: { title: "Planner API", version: "1.0.0" } })

    expect(document.paths["/api/v1/folders/{folderId}"]?.["get"]).toMatchObject({
      parameters: [{ name: "folderId", in: "path", required: true, schema: { type: "string" } }],
      responses: {
        "200": { content: { "application/json": { schema: { type: "object" } } } },
        "400": {},
        "401": { content: { "application/json": { schema: { properties: { _tag: { const: "Unauthenticated" } } } } } },
        "404": { content: { "application/json": { schema: { properties: { _tag: { const: "FolderNotFound" } } } } } },
      },
    })
    expect(document.paths["/api/v1/folders"]?.["post"]).toMatchObject({
      operationId: "createFolder",
      requestBody: { required: true },
      responses: { "201": {}, "400": {}, "413": {}, "415": {} },
    })
  })

  it("refuses path params the URL parser would resolve to another route", async () => {
    const item = Api.get("/items/:id", { params: Schema.object({ id: Schema.string() }) })
    const { call } = await connect()

    for (const id of ["..", ".", ""]) {
      // oxlint-disable-next-line no-await-in-loop -- one call per unsafe value.
      expect(await call(Api.call(item, { params: { id } }))).toMatchObject({
        _tag: "Err",
        error: { _tag: "TransportError" },
      })
    }
  })

  it("sends no body when the body schema accepts undefined and none is given", async () => {
    const touch = Api.post("/api/v1/folders/touch", { body: Schema.union(CreateFolder, Schema.undefined()) })
    const route = Api.implement(touch, () => Fx.ok(undefined))
    const { runtime } = await open(FoldersLive)
    const fetch = Server.handler(pipe(Server.router([route]), Server.respond({})), runtime)
    const client = Client.layer({ url: "http://planner.test", fetch })

    const exit = await Fx.runPromise(pipe(Api.call(touch, { body: undefined }), Provide.layers(client)))

    expect(exit).toEqual({ _tag: "Ok", value: undefined })
  })

  it("fails with StatusError when a listed status carries a built-in failure", async () => {
    class Rejected extends Data.TaggedError("Rejected")<{ readonly reason: string }> {}
    const errors = { Rejected: { status: 400, schema: Schema.error(Rejected, { reason: Schema.string() }) } }
    // The server runs a stricter version of the contract than the client calls, as after a deploy.
    const strict = Api.get("/checks/:id", {
      params: Schema.object({ id: Schema.pipe(Schema.string(), Schema.minLength(3)) }),
      errors,
    })
    const loose = Api.get("/checks/:id", { params: Schema.object({ id: Schema.string() }), errors })
    const route = Api.implement(strict, ({ params }) =>
      Fx.gen(function* () {
        if (params.id === "zzz") return yield* new Rejected({ reason: "closed" })
      }),
    )
    const { runtime } = await open(FoldersLive)
    const fetch = Server.handler(pipe(Server.router([route]), Server.respond({})), runtime)
    const client = Client.layer({ url: "http://planner.test", fetch })

    const exit = await Fx.runPromise(pipe(Api.call(loose, { params: { id: "ab" } }), Provide.layers(client)))

    expect(exit).toMatchObject({ _tag: "Err", error: { _tag: "StatusError", status: 400 } })
    expect(
      Api.openapi([strict], { info: { title: "t", version: "1" } }).paths["/checks/{id}"]?.["get"]?.responses["400"],
    ).toMatchObject({ content: { "application/json": { schema: { anyOf: [{}, {}] } } } })
  })

  it("refuses a success schema on a status that carries no body", () => {
    expect(() => Api.post("/api/v1/folders", { success: Folder, status: 204 })).toThrow("carries no body")
  })

  it("refuses to move a contract route under a prefix", () => {
    const routes = [getFolderRoute] as unknown as ReadonlyArray<Server.Route>

    expect(() => Server.prefix("/v2", routes)).toThrow("Server.prefix cannot move a contract route")
  })
})
