# @understudy-build/fx

Typed effect runtime for TypeScript that tracks success values, domain errors, and service dependencies in `Fx<A, E, R>`, with two-way schemas, HTTP client/server/contracts, and structured concurrency. Inspired by [Effect.ts](https://effect.website).

Requires Node `>=24.11.0`.

```bash
pnpm add @understudy-build/fx
```

## Quick start

Building an `Fx` describes work without running it. Provide every required service, then run it with `Fx.runPromise` or `Fx.runSync`. Both return a four-variant `Exit`.

```ts
import { Data, Exit, Fx, Layer, Provide, Service, pipe } from "@understudy-build/fx"

type Folder = { readonly id: string; readonly name: string }

class FolderNotFound extends Data.TaggedError("FolderNotFound")<{ readonly folderId: string }> {}

const Folders = Service.tag<{
  readonly getById: (folderId: string) => Fx.Fx<Folder, FolderNotFound>
}>()("Folders")

const readFolderName = Fx.gen(function* (folderId: string) {
  const folders = yield* Folders
  const folder = yield* folders.getById(folderId)
  return folder.name
})
// (folderId: string) => Fx<string, FolderNotFound, "Folders">

const FoldersLive = Layer.ok(Folders, {
  getById: (folderId) =>
    folderId === "folder_1" ? Fx.ok({ id: "folder_1", name: "Recipes" }) : Fx.err(new FolderNotFound({ folderId })),
})

const exit = await Fx.runPromise(pipe(readFolderName("folder_1"), Provide.layers(FoldersLive)))

const status = Exit.match(exit, {
  Ok: (name) => `200 ${name}`,
  Err: (error) =>
    Data.match(error, {
      FolderNotFound: ({ folderId }) => `404 missing ${folderId}`,
    }),
  Defect: () => "500 unexpected defect",
  Interrupted: () => "503 cancelled",
})
// => "200 Recipes"
```

```mermaid
flowchart LR
  Build["Fx.gen"] -->|"Provide.layers / Runtime.open"| Run["runSync / runPromise"]
  Run --> Ok["Ok (value)"]
  Run -.->|"domain error"| Err["Err (error)"]
  Run -.->|"unhandled throw"| Defect["Defect"]
  Run -.->|"signal / Fiber.interrupt"| Interrupted["Interrupted"]
```

- `Fx.runSync` and `Fx.runPromise` reject effects with unprovided requirements at compile time. `Fx.runSync` produces an `Fx.AsyncBoundaryError` defect if execution reaches suspended work.
- `Exit.match` requires all four branches and `Data.match` requires every error `_tag`, so adding a domain error breaks the build until handled.
- Yielding a `Data.TaggedError` instance, `Result`, or `Option` inside `Fx.gen` short-circuits into `Err`.

## Layers, scopes, and runtime

Compose services with `Layer.merge` (resolved by service key regardless of order) and tie cleanup to the layer's `Scope` with `Fx.acquireRelease`. For long-lived apps, build shared layers once with `Runtime.open` and drain cleanly on shutdown.

```ts
import { Data, Exit, Fx, Layer, Provide, Runtime, Service, pipe } from "@understudy-build/fx"

class DatabaseFailed extends Data.TaggedError("DatabaseFailed")<{ readonly cause: unknown }> {}
type Pool = { readonly query: (sql: string) => Promise<ReadonlyArray<unknown>>; readonly end: () => Promise<void> }
declare function connectPool(): Promise<Pool>

const Db = Service.tag<Pool>()("@acme/db/Pool")
const CurrentActor = Service.tag<{ readonly userId: string }>()("CurrentActor")

const DbLive = Layer.fx(
  Db,
  Fx.acquireRelease(
    Fx.tryPromise({ try: () => connectPool(), catch: (cause) => new DatabaseFailed({ cause }) }),
    (db) => Fx.promise(() => db.end()),
  ),
)

const runtime = Exit.getOrThrow(await Runtime.open(DbLive))

function runForUser(userId: string, signal: AbortSignal) {
  const work = Fx.gen(function* () {
    const db = yield* Db
    const actor = yield* CurrentActor
    return { actor: actor.userId, rows: yield* Fx.promise(() => db.query("select 1")) }
  })
  return runtime.runPromise(pipe(work, Provide.service(CurrentActor, { userId })), { signal })
}

// On SIGTERM:
await runtime.close({ drain: "10 seconds" })
```

See [Effects, layers, and runtime](./docs/effects.md) for `Layer.provide` release ordering, testing swaps, fibers, cancellation, `Fx.forEach`, `Fx.retry`, `Schedule`, and `Data.matchPartial`.

## Schemas

`Schema<T, E>` decodes untrusted wire values `E` into typed values `T`, encodes `T` back into `E`, emits JSON Schema 2020-12, and implements [Standard Schema](https://standardschema.dev/).

```ts
import { Result, Schema } from "@understudy-build/fx"

const Page = Schema.object({
  limit: Schema.optional(Schema.pipe(Schema.number(), Schema.integer(), Schema.min(1), Schema.max(100)), {
    default: () => 20,
  }),
  cursor: Schema.optional(Schema.string()),
})

const url = new URL("https://example.com/products?limit=25")
const coerced = Schema.coerce(Page, Object.fromEntries(url.searchParams))

const response = Result.match(Schema.decode(Page, coerced), {
  Ok: ({ limit }) => Response.json({ limit }),
  Err: (error) => Response.json({ issues: error.issues }, { status: 400 }),
})
```

`Schema.object` strips unknown keys by default (`{ unknown: "reject" }` reports them), `Schema.optional` allows an absent key (not `undefined`), and `Schema.Error` issues never hold the rejected input value.

See [Schemas, brands, and data values](./docs/schema.md) for coercion rules, two-way transforms, `Schema.tagged` / `Schema.struct` / `Schema.error`, `Schema.jsonSchema`, `Brand`, and `Data`.

## HTTP

HTTP lives in optional subpath entries and is not re-exported from `@understudy-build/fx`:

- `@understudy-build/fx/http` exports `Client`, `Server`, and `Api` for any Web Fetch host.
- `@understudy-build/fx/http/node` exports `Node` to listen on `node:http`.

```ts
import { Data, Exit, Fx, Layer, Runtime, Schema, Service, pipe } from "@understudy-build/fx"
import { Api, Server } from "@understudy-build/fx/http"
import { Node } from "@understudy-build/fx/http/node"

const FolderId = Schema.pipe(Schema.string(), Schema.pattern(/^folder_/u), Schema.brand("FolderId"))
type FolderId = Schema.Type<typeof FolderId>
const FolderSchema = Schema.object({ id: FolderId, name: Schema.string() })
type Folder = Schema.Type<typeof FolderSchema>

class FolderNotFound extends Data.TaggedError("FolderNotFound")<{ readonly folderId: FolderId }> {}
const Folders = Service.tag<{ readonly getById: (id: FolderId) => Fx.Fx<Folder, FolderNotFound> }>()("Folders")

export const getFolder = Api.get("/api/v1/folders/:folderId", {
  params: Schema.object({ folderId: FolderId }),
  success: FolderSchema,
  errors: { FolderNotFound: { status: 404, schema: Schema.error(FolderNotFound, { folderId: FolderId }) } },
})

const app = pipe(
  Server.router([
    Api.implement(getFolder, ({ params }) =>
      Fx.gen(function* () {
        return yield* (yield* Folders).getById(params.folderId)
      }),
    ),
  ]),
  Server.respond({}),
  Server.cors({ origin: ["https://planner.app"] }),
)

const AppLive = Layer.ok(Folders, { getById: (folderId) => Fx.err(new FolderNotFound({ folderId })) })
const server = Exit.getOrThrow(
  await Runtime.open(pipe(Node.serve(app, { port: 4000, drain: "10 seconds" }), Layer.provide(AppLive))),
)
process.once("SIGTERM", () => void server.close())
```

Listed contract errors decode back into the same `Data.TaggedError` via `Api.call(getFolder, { params: { folderId } })`, and `Api.openapi([getFolder], { info })` emits OpenAPI 3.1.

See [HTTP](./docs/http.md) for `Client` retries and tracing, `Server` routing and middleware, `Node.serve` graceful drain, and in-process testing.

## Observability, streams, and worker threads

- Logging and tracing live in fiber execution state rather than service requirements. Use `Fx.gen({ operation, kind, fields })`, `Log.layer(Log.json())`, `Log.annotate`, and `Trace.layer` / `Trace.memory()`. See [Observability](./docs/observability.md).
- Pull-based, scoped `Stream` pipelines integrate with `Fx` and `Scope` (`Stream.fromIterable`, `Stream.fromAsyncIterable`, `Stream.fromReadableStream`, `Stream.unfold`, `Stream.mapFx`, `Stream.flatMap`, `Stream.take`, `Stream.runCollect`).
- Offload CPU work and typed `Fx` / `Stream` modules to worker threads with `@understudy-build/fx/worker` and `@understudy-build/fx/worker/node` (`Worker.fn`, `Worker.map`, `Worker.define`, `NodeWorker.pool`, `NodeWorker.layer`, `NodeWorker.serve`, and in-process `Worker.inlinePool` / `Worker.inlineLayer`). See [Worker threads](./docs/worker.md).

## Standalone utilities

Every utility below works without running `Fx`:

```ts
import { Option, Order, Predicate, Queue, Result, flow } from "@understudy-build/fx"

// Option for expected absence, Result for expected failure (sync callbacks; data-first or pipe)
const searchTerm = flow(
  (raw: string | null) => Option.fromNullable(raw),
  Option.map((value) => value.trim()),
  Option.filter((value) => value.length > 0),
)
const parseJson = (raw: string) => Result.fromTry(() => JSON.parse(raw) as unknown)

// Composable total comparators returning new arrays
const sortNames = Order.sortBy(Order.locale("en", { sensitivity: "base" }))

// Type-guard-preserving predicates (contains is case-insensitive by default)
const isStringOrNumber = Predicate.or(
  (v: unknown): v is string => typeof v === "string",
  (v: unknown): v is number => typeof v === "number",
)

// Promise-based FIFO queue with concurrency, backpressure capacity, close() and abort(reason)
const uploads = Queue.make({ capacity: 100, concurrency: 4 })
```

- `Result.fromTry(fn)` wraps throws in `Result.ThrownError` (`error.cause` holds the thrown value); pass `{ try, catch }` to map to a domain error.
- `Order.string` sorts by code points; `Order.locale` defaults to `"en"` with `{ numeric: true }` and builds its `Intl.Collator` once.
- `Queue.make` defaults both `capacity` and `concurrency` to `"unbounded"`. `close()` drains accepted tasks; `abort(reason)` rejects waiting tasks and aborts running signals.

## Guides

- [Effects, layers, and runtime](./docs/effects.md) (`Fx`, `Service`, `Layer`, `Provide`, `Runtime`, `Scope`, `Fiber`, `Exit`, `Schedule`, `Duration`)
- [Schemas, brands, and data values](./docs/schema.md) (`Schema`, `Brand`, `Data`)
- [HTTP](./docs/http.md) (`Client`, `Server`, `Api`, `Node`)
- [Observability](./docs/observability.md) (`Log`, `Trace`, named operations)
- [Worker threads](./docs/worker.md) (`Worker`, `NodeWorker`, `Stream`)

## Subpath imports

Every core module is exported both from `@understudy-build/fx` and from its own subpath (`@understudy-build/fx/schema`, `@understudy-build/fx/result`, `@understudy-build/fx/stream`, `@understudy-build/fx/queue`, and so on). HTTP and worker modules live only on optional subpaths: `@understudy-build/fx/http`, `@understudy-build/fx/http/node`, `@understudy-build/fx/worker`, and `@understudy-build/fx/worker/node`.

## License

MIT
