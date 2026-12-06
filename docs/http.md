# HTTP

HTTP lives in two optional subpath entries and is not re-exported from `@understudy-build/fx`:

- `@understudy-build/fx/http` exports `Client`, `Server`, and `Api` with zero Node dependencies (runs on any Web Fetch host).
- `@understudy-build/fx/http/node` exports `Node` to serve an app over `node:http`.

```mermaid
flowchart LR
  Request["Web Request"] --> Handler["Server.handler / Node.serve"]
  Handler --> Cors["Server.cors"]
  Cors --> Respond["Server.respond"]
  Respond --> Router["Server.router"]
  Router --> Middleware["Server.use (Provide.layers)"]
  Middleware --> Route["Route / Api.implement"]
  Route -.->|"listed Api error"| Router
  Router -.->|"domain / built-in Err"| Respond
  Respond -.->|"Defect -> 500, Interrupted -> 503"| Handler
```

## Client

`Client.layer` provides `Client.Tag` (`Client.Key`) over `fetch`. Verb helpers (`Client.get`, `post`, `put`, `patch`, `delete`) only fail with `TransportError`; body readers (`Client.json`, `Client.text`) check for 2xx and fail with `StatusError` or `DecodeError`.

```ts
import { Duration, Fx, Schedule, Schema, Service } from "@understudy-build/fx"
import { Client } from "@understudy-build/fx/http"

const JobStatus = Schema.object({ state: Schema.literal("pending", "done") })
const Session = Service.tag<{ readonly token: () => Fx.Fx<string> }>()("Session")

const pollStatus = Fx.gen(function* (jobId: string) {
  const response = yield* Client.get(`/jobs/${jobId}`)
  return yield* Client.json(response, JobStatus)
})
// (jobId: string) => Fx<{ readonly state: "pending" | "done" }, TransportError | StatusError | DecodeError, Client.Key>

const ApiClient = Client.layer({
  url: "https://api.example.com",
  headers: () =>
    Fx.gen(function* () {
      return { authorization: `Bearer ${yield* (yield* Session).token()}` }
    }),
  retry: Schedule.exponential({ retries: 3, baseDelay: Duration.millis(200) }),
})
```

- `url` resolves relative request paths (defaults to `globalThis.location.href` in browsers).
- `headers` runs on every attempt (after request headers, so it overrides them) and can yield services from the layer graph or the calling fiber.
- `retry` retries `TransportError` and statuses `408`, `429`, `500`, `502`, `503`, `504` on `GET`, `HEAD`, `OPTIONS`, `PUT`, and `DELETE`. Pass `{ schedule, methods }` to retry other methods. On transient responses, the previous body is cancelled before retrying.
- `StatusError` holds the unread `response` so callers can inspect error bodies. `Client.post(url, { json, schema })` encodes request bodies through `schema` (a schema failure on an already-typed value throws as a defect).
- Every attempt opens a client span (`HTTP {METHOD}` with query/credentials stripped from `url.full`), sends `traceparent` when inside a trace, and aborts both `fetch` and body reads on fiber interruption.

## Server

The incoming `Request` is a service (`Server.Request`). Middleware is any function `(app) => app`, including `Provide.layers(...)` for request-scoped services.

```ts
import { Data, Exit, Fx, Layer, Provide, Runtime, Schema, Service, pipe } from "@understudy-build/fx"
import { Server } from "@understudy-build/fx/http"

const FolderId = Schema.pipe(Schema.string(), Schema.pattern(/^folder_/u), Schema.brand("FolderId"))
type FolderId = Schema.Type<typeof FolderId>
const FolderParams = Schema.object({ folderId: FolderId })
const FolderSchema = Schema.object({ id: FolderId, name: Schema.string() })
type Folder = Schema.Type<typeof FolderSchema>

class FolderNotFound extends Data.TaggedError("FolderNotFound")<{ readonly folderId: FolderId }> {}
class Unauthenticated extends Data.TaggedError("Unauthenticated") {}

const Folders = Service.tag<{ readonly getById: (id: FolderId) => Fx.Fx<Folder, FolderNotFound> }>()("Folders")
const CurrentActor = Service.tag<{ readonly userId: string }>()("CurrentActor")

const CurrentActorLive = Layer.fx(
  CurrentActor,
  Fx.gen(function* () {
    const request = yield* Server.Request
    const userId = request.headers.get("x-user-id")
    if (!userId) return yield* new Unauthenticated()
    return { userId }
  }),
)

const getFolder = Server.get("/:folderId", (params) =>
  Fx.gen(function* () {
    const { folderId } = yield* Server.params(FolderParams, params)
    const folder = yield* (yield* Folders).getById(folderId)
    return Server.json(folder, { schema: FolderSchema })
  }),
)

const app = pipe(
  Server.router([Server.prefix("/api/v1/folders", Server.use(Provide.layers(CurrentActorLive), [getFolder]))]),
  Server.respond({
    FolderNotFound: () => Server.json({ message: "Folder not found" }, { status: 404 }),
    Unauthenticated: () => Server.empty(401),
  }),
  Server.cors({ origin: ["https://planner.app"] }),
)

const runtime = Exit.getOrThrow(
  await Runtime.open(
    Layer.ok(Folders, {
      getById: (folderId) => Fx.err(new FolderNotFound({ folderId })),
    }),
  ),
)
const fetchHandler = Server.handler(app, runtime)
```

- `Server.params`, `Server.query`, and `Server.headers` coerce string values before decoding (repeated query keys become arrays; header names are lowercased). `Server.body(schema, { limit })` requires `content-type: application/json`, defaults `limit` to `1 MiB` (`1_048_576` bytes), and caches the read bytes per `Request` so middleware and handlers can both read it.
- `Server.router` matches static segments before `:params` in any declaration order, answers `HEAD` using `GET` without a body, throws on duplicate method+template pairs, and opens a server span `{method} {template}` continuing any incoming `traceparent`. `Server.prefix` requires a static prefix; a `"/"` route inside a prefix matches both `/prefix` and `/prefix/`.
- `Server.respond` requires a handler for every domain error tag. Built-in failures carry default JSON responses and may be omitted or overridden:

| Failure                       | Default status                      |
| ----------------------------- | ----------------------------------- |
| `Server.InvalidRequest`       | `400` (`{ message, part, issues }`) |
| `Server.RouteNotFound`        | `404`                               |
| `Server.MethodNotAllowed`     | `405` (with `Allow` header)         |
| `Server.PayloadTooLarge`      | `413`                               |
| `Server.UnsupportedMediaType` | `415`                               |

- Apply `Server.cors` _after_ `Server.respond` so error responses carry CORS headers too. `origin` defaults to `"*"`, `methods` to `GET, HEAD, PUT, PATCH, POST, DELETE`, and preflight `headers` echoes `access-control-request-headers`.
- `Server.handler(app, runtime)` rejects apps with unmapped errors or missing services at compile time. It propagates a valid `x-request-id` (or generates a UUID), logs `http.request.completed`, answers defects with `500` and interruptions with `503`, and never closes `runtime`.

## Node listener

`Node.serve` wraps an app in a `Layer` owned by the runtime. Provide application services with `Layer.provide(AppLive)` so they start before the listener and close after it drains.

```ts
import { Exit, Fx, Layer, Runtime, pipe } from "@understudy-build/fx"
import { Server } from "@understudy-build/fx/http"
import { Node } from "@understudy-build/fx/http/node"

const app = pipe(Server.router([Server.get("/health", () => Fx.ok(Server.json({ ok: true })))]), Server.respond({}))

const AppLive = Layer.merge()
const server = Exit.getOrThrow(
  await Runtime.open(pipe(Node.serve(app, { port: 4000, drain: "10 seconds" }), Layer.provide(AppLive))),
)
process.once("SIGTERM", () => void server.close())
```

- Defaults: `port: 0` (OS-assigned, exposed through `Node.Address`), `host: "localhost"`, `drain: 0`.
- Binding failures return a typed `Node.ListenError` on startup.
- On shutdown, `Node.serve` refuses new requests on keep-alive sockets with `503`, waits up to `drain` for in-flight requests, interrupts the rest (which write `503`), closes all connections, then releases `AppLive`.

## Shared contracts and OpenAPI

Declare an endpoint once in a shared module to implement it on the server, call it from the client with decoded domain errors, and generate OpenAPI 3.1.

```ts
import { Data, Fx, Schema, Service } from "@understudy-build/fx"
import { Api } from "@understudy-build/fx/http"

const FolderId = Schema.pipe(Schema.string(), Schema.pattern(/^folder_/u), Schema.brand("FolderId"))
type FolderId = Schema.Type<typeof FolderId>
const FolderParams = Schema.object({ folderId: FolderId })
const FolderSchema = Schema.object({ id: FolderId, name: Schema.string() })
type Folder = Schema.Type<typeof FolderSchema>

class FolderNotFound extends Data.TaggedError("FolderNotFound")<{ readonly folderId: FolderId }> {}
const Folders = Service.tag<{ readonly getById: (id: FolderId) => Fx.Fx<Folder, FolderNotFound> }>()("Folders")

export const getFolderEndpoint = Api.get("/api/v1/folders/:folderId", {
  params: FolderParams,
  success: FolderSchema,
  errors: {
    FolderNotFound: { status: 404, schema: Schema.error(FolderNotFound, { folderId: FolderId }) },
  },
})

// Server
const route = Api.implement(getFolderEndpoint, ({ params }) =>
  Fx.gen(function* () {
    return yield* (yield* Folders).getById(params.folderId)
  }),
)

// Client: Fx<Folder, FolderNotFound | TransportError | StatusError | DecodeError, Client.Key>
const fetchFolder = (folderId: FolderId) => Api.call(getFolderEndpoint, { params: { folderId } })

const openapi = Api.openapi([getFolderEndpoint], { info: { title: "Planner API", version: "1.0.0" } })
```

- Endpoints without `success` default to status `204` (`200` with `success`). `Api.get` and `Api.delete` reject `body` schemas.
- `Api.implement` encodes listed errors using their declared status and schema; `Api.call` decodes matching statuses back into the same `Data.TaggedError`. Unlisted errors pass through to `Server.respond`.
- Middleware applied via `Server.use` runs inside the contract's error encoding, so a listed error raised by middleware (such as an auth failure) still encodes through the contract.
- `Server.router` fails to typecheck if a contract lists an error tag that neither its handler nor its middleware can raise.
- `Server.prefix` refuses contract routes because `Api.call` targets the contract's full path.
- `Api.openapi` emits OpenAPI `3.1.0`, automatically documenting `400` when any request part is decoded and `413`/`415` when `body` is declared.

## Testing HTTP in-process

Pass `Server.handler(app, runtime)` directly as `Client.layer`'s `fetch` option to run real routes, middleware, schemas, and `Api.call` without opening a socket:

```ts
import { Exit, Fx, Layer, Provide, Runtime, Schema, pipe } from "@understudy-build/fx"
import { Api, Client, Server } from "@understudy-build/fx/http"
import { expect, it } from "vitest"

const ping = Api.get("/ping", { success: Schema.object({ ok: Schema.boolean() }) })

it("serves contracts in-process", async () => {
  const app = pipe(Server.router([Api.implement(ping, () => Fx.ok({ ok: true }))]), Server.respond({}))
  const runtime = Exit.getOrThrow(await Runtime.open(Layer.merge()))
  try {
    const exit = await Fx.runPromise(
      pipe(Api.call(ping), Provide.layers(Client.layer({ url: "http://test", fetch: Server.handler(app, runtime) }))),
    )
    expect(exit).toEqual({ _tag: "Ok", value: { ok: true } })
  } finally {
    await runtime.close()
  }
})
```
