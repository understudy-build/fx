import { expectTypeOf, it } from "vitest"

import { Data, Fx, Provide, Schema } from "../../index.ts"
import { Api, Server } from "../index.ts"
import type { Client } from "../index.ts"
import {
  CreateFolder,
  CurrentActorLive,
  Folder,
  FolderId,
  FolderNotFound,
  FolderParams,
  Unauthenticated,
} from "./fixture.ts"

class NotAMember extends Data.TaggedError("NotAMember")<{ readonly folderId: FolderId }> {}

const FolderNotFoundSchema = Schema.error(FolderNotFound, { folderId: FolderId })
const UnauthenticatedSchema = Schema.error(Unauthenticated, {})
const getFolder = Api.get("/api/v1/folders/:folderId", {
  params: FolderParams,
  success: Folder,
  errors: {
    FolderNotFound: { status: 404, schema: FolderNotFoundSchema },
    Unauthenticated: { status: 401, schema: UnauthenticatedSchema },
  },
})
const createFolder = Api.post("/api/v1/folders", { body: CreateFolder, success: Folder, status: 201 })
const authenticated = Provide.layers(CurrentActorLive)

it("hands the handler decoded parts and expects the success type", () => {
  Api.implement(getFolder, (parts) => {
    expectTypeOf(parts.params).toEqualTypeOf<{ readonly folderId: FolderId }>()
    expectTypeOf(parts.body).toEqualTypeOf<undefined>()
    return Fx.err(new FolderNotFound({ folderId: parts.params.folderId }))
  })
  Api.implement(createFolder, (parts) => {
    expectTypeOf(parts.body).toEqualTypeOf<{ readonly name: string }>()
    return Fx.ok({} as Folder)
  })
  // @ts-expect-error The handler must return a Folder.
  Api.implement(createFolder, (parts) => Fx.ok({ name: parts.body.name }))
})

it("types a call's parts, success and listed errors", () => {
  const call = Api.call(getFolder, { params: { folderId: "folder_1" as FolderId } })

  expectTypeOf<Fx.ValueOf<typeof call>>().toEqualTypeOf<Folder>()
  expectTypeOf<Fx.ErrorOf<typeof call>["_tag"]>().toEqualTypeOf<
    "FolderNotFound" | "Unauthenticated" | "TransportError" | "StatusError" | "DecodeError"
  >()
  expectTypeOf<Fx.RequirementsOf<typeof call>>().toEqualTypeOf<Client.Key>()
  // Type-check these calls without running them: they would need a client.
  expectTypeOf(() => {
    // @ts-expect-error The contract needs params.
    Api.call(getFolder)
    // @ts-expect-error A plain string is not a FolderId.
    Api.call(getFolder, { params: { folderId: "folder_1" } })
  }).toBeFunction()
})

it("checks a contract's params, error tags and body", () => {
  expectTypeOf(() => {
    // @ts-expect-error The schema names folderId; the template names id.
    Api.get("/api/v1/folders/:id", { params: FolderParams })
    // @ts-expect-error The FolderNotFound entry decodes to Unauthenticated.
    Api.get("/api/v1/folders", { errors: { FolderNotFound: { status: 404, schema: UnauthenticatedSchema } } })
    // @ts-expect-error A GET carries no body.
    Api.get("/api/v1/folders", { body: CreateFolder })
  }).toBeFunction()
})

it("rejects a listed error that neither the handler nor its middleware raises", () => {
  const listsNotFound = Api.get("/api/v1/teams", {
    errors: { FolderNotFound: { status: 404, schema: FolderNotFoundSchema } },
  })
  const unraised = Api.implement(listsNotFound, () => Fx.ok(undefined))
  expectTypeOf(() => {
    // @ts-expect-error Contract GET /api/v1/teams lists errors no handler or middleware raises: FolderNotFound
    Server.router([unraised])
  }).toBeFunction()

  const listsUnauthenticated = Api.get("/api/v1/me", {
    errors: { Unauthenticated: { status: 401, schema: UnauthenticatedSchema } },
  })
  const app = Server.router(Server.use(authenticated, [Api.implement(listsUnauthenticated, () => Fx.ok(undefined))]))
  expectTypeOf<Fx.ErrorOf<typeof app>["_tag"]>().toEqualTypeOf<
    "RouteNotFound" | "MethodNotAllowed" | "InvalidRequest"
  >()
})

it("keeps each route's own errors through middleware", () => {
  const getFolderRoute = Api.implement(getFolder, ({ params }) =>
    Fx.gen(function* () {
      if (params.folderId === "folder_secret") return yield* new NotAMember({ folderId: params.folderId })
      return yield* new FolderNotFound({ folderId: params.folderId })
    }),
  )
  const createFolderRoute = Api.implement(createFolder, () => Fx.ok({} as Folder))
  const app = Server.router(Server.use(authenticated, [getFolderRoute, createFolderRoute]))

  // createFolder does not list FolderNotFound, but it cannot raise it either.
  expectTypeOf<Fx.ErrorOf<typeof app>["_tag"]>().toEqualTypeOf<
    | "NotAMember"
    | "Unauthenticated"
    | "InvalidRequest"
    | "PayloadTooLarge"
    | "UnsupportedMediaType"
    | "RouteNotFound"
    | "MethodNotAllowed"
  >()
})

it("keeps contract routes out of Server.prefix", () => {
  const route = Api.implement(createFolder, () => Fx.ok({} as Folder))
  expectTypeOf(() => {
    // @ts-expect-error The contract owns its full path.
    Server.prefix("/v2", [route])
  }).toBeFunction()
})
