import { Data, Fx, Layer, Log, Runtime, Schema, Service, Trace } from "../../index.ts"
import type { Log as LogTypes } from "../../log/index.ts"
import { Server } from "../index.ts"

export const FolderId = Schema.pipe(Schema.string(), Schema.pattern(/^folder_/u), Schema.brand("FolderId"))
export type FolderId = Schema.Type<typeof FolderId>
export const Folder = Schema.object({ id: FolderId, name: Schema.string(), createdAt: Schema.date() })
export type Folder = Schema.Type<typeof Folder>
export const FolderParams = Schema.object({ folderId: FolderId })
export const CreateFolder = Schema.object({ name: Schema.pipe(Schema.string(), Schema.minLength(1)) })

export class FolderNotFound extends Data.TaggedError("FolderNotFound")<{ readonly folderId: FolderId }> {}
export class Unauthenticated extends Data.TaggedError("Unauthenticated")<{}> {}

export const recipes: Folder = {
  id: "folder_1" as FolderId,
  name: "Recipes",
  createdAt: new Date("2026-11-07T10:00:00.000Z"),
}

/** The folder store: `recipes` exists, every other id is missing. */
export const Folders = Service.tag<{
  readonly getById: (folderId: FolderId) => Fx.Fx<Folder, FolderNotFound>
  readonly create: (name: string) => Fx.Fx<Folder>
}>()("Folders")
export const FoldersLive = Layer.ok(Folders, {
  getById: (folderId) => (folderId === recipes.id ? Fx.ok(recipes) : Fx.err(new FolderNotFound({ folderId }))),
  create: (name) => Fx.ok({ ...recipes, id: "folder_2" as FolderId, name }),
})

export const CurrentActor = Service.tag<{ readonly userId: string }>()("CurrentActor")
/** Reads a bearer token from the request; `token-<user>` authenticates `<user>`. */
export const CurrentActorLive = Layer.fx(
  CurrentActor,
  Fx.gen(function* () {
    const request = yield* Server.Request
    const token = request.headers.get("authorization")?.replace(/^Bearer token-/u, "")
    if (token === undefined || token === request.headers.get("authorization")) return yield* new Unauthenticated()
    return { userId: token }
  }),
)

export const getFolder = Server.get("/:folderId", (params) =>
  Fx.gen(function* () {
    const { folderId } = yield* Server.params(FolderParams, params)
    const folders = yield* Folders
    return Server.json(yield* folders.getById(folderId), { schema: Folder })
  }),
)

export const createFolder = Server.post("/", () =>
  Fx.gen(function* () {
    const input = yield* Server.body(CreateFolder)
    const folders = yield* Folders
    return Server.json(yield* folders.create(input.name), { schema: Folder, status: 201 })
  }),
)

export const folderErrors = {
  FolderNotFound: () => Server.json({ message: "Folder not found" }, { status: 404 }),
  Unauthenticated: () => Server.empty(401),
}

/** Capture log events and spans, and open a runtime over `layer`. */
export async function open<R>(layer: Layer.Layer<R>) {
  const events: LogTypes.Event[] = []
  const tracer = Trace.memory()
  const opened = await Runtime.open(
    Layer.merge(layer, Log.layer({ log: (event) => events.push(event) }), Trace.layer(tracer)),
  )
  if (opened._tag !== "Ok") throw new Error("runtime failed to open", { cause: opened })
  return { runtime: opened.value, events, tracer }
}

export const request = (path: string, init?: RequestInit) => new Request(`http://localhost${path}`, init)
