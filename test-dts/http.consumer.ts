import { Data, Fx, Layer, Provide, Runtime, Schema, Service, pipe } from "@understudy-build/fx"
import { Api, Client, Server } from "@understudy-build/fx/http"

// The http entry compiles without Node's declarations: it only uses fetch types.
const FolderId = Schema.pipe(Schema.string(), Schema.brand("FolderId"))
type FolderId = Schema.Type<typeof FolderId>
const Folder = Schema.object({ id: FolderId, name: Schema.string() })
type Folder = Schema.Type<typeof Folder>
class FolderNotFound extends Data.TaggedError("FolderNotFound")<{ readonly folderId: FolderId }> {}

const Folders = Service.tag<{ readonly getById: (id: FolderId) => Fx.Fx<Folder, FolderNotFound> }>()(
  "@consumer/Folders",
)

export const getFolder = Api.get("/folders/:folderId", {
  params: Schema.object({ folderId: FolderId }),
  success: Folder,
  errors: { FolderNotFound: { status: 404, schema: Schema.error(FolderNotFound, { folderId: FolderId }) } },
})

export const route = Api.implement(getFolder, ({ params }) =>
  Fx.gen(function* () {
    return yield* (yield* Folders).getById(params.folderId)
  }),
)

export const health = Server.get("/health", () => Fx.ok(Server.json({ ok: true })))

export const app = pipe(Server.router([route, health]), Server.respond({}))

export const FoldersLive = Layer.provide(
  Layer.ok(Folders, { getById: (id) => Fx.err(new FolderNotFound({ folderId: id })) }),
  Layer.merge(),
)

export async function start() {
  const opened = await Runtime.open(FoldersLive)
  if (opened._tag !== "Ok") throw new Error("startup")
  const fetch = Server.handler(app, opened.value)
  const call = pipe(
    Api.call(getFolder, { params: { folderId: "folder_1" as FolderId } }),
    Provide.layers(Client.layer({ url: "http://localhost", fetch })),
  )
  return Fx.runPromise(call)
}
